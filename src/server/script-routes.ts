// Starting, following and reading generated scripts.
import { asc, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { startStagedPlan } from "../planning/engine.ts";
import { aiCalls, researchSources, scriptChapters, scriptVersions } from "../db/schema.ts";
import {
  cancelScript,
  estimateScript,
  latestRun,
  retryScript,
  startScript,
  type RunState,
  type ScriptDeps,
} from "../scriptwriting/engine.ts";
import { paramsSchema, WORDS_PER_MINUTE, type Fact, type ScriptParams } from "../scriptwriting/model.ts";
import { createProject, getProject } from "../services/projects.ts";
import { getContact, researchSettingsSchema, setContact } from "../services/research-settings.ts";
import { approveVersion, saveEdit, saveText, scriptToText } from "../scriptwriting/editing.ts";
import { retelling, startRetell } from "../scriptwriting/retell.ts";
import { checkResults, factCheckEstimate, FACTCHECK_JOB, startFactCheck } from "../scriptwriting/factcheck.ts";
import { priceOrNull, selectModel } from "../services/llm.ts";
import {
  API,
  type EstimateInfo,
  type ResearchSettingsInfo,
  type ScriptPage,
  type ScriptRunInfo,
} from "./contract.ts";

const idParams = z.object({ id: z.string() });

/**
 * A short name for the list and the page header: the working title when the request gives one,
 * otherwise the topic up to its first colon or whole words, never cut in the middle of a word.
 */
export function projectTitle({ topic, instructions }: { topic: string; instructions: string }): string {
  const named = /working title:\s*["“]([^"”\n]{3,100})["”]/i.exec(instructions)?.[1];
  if (named) return named.trim();
  const head = topic.split(":")[0]!.trim();
  const base = head.length >= 12 ? head : topic;
  if (base.length <= 80) return base;
  const words = base.slice(0, 80).split(" ");
  words.pop();
  return `${words.join(" ")}…`;
}
const choiceSchema = z.object({ provider: z.string().min(1).optional(), model: z.string().min(1).optional() });
const keyBody = z.object({ apiKey: z.string().trim().regex(/^\S{8,400}$/, "That does not look like an API key") });

export function scriptRoutes(server: FastifyInstance, dataDir: string, scripts: ScriptDeps): void {
  const { llm } = scripts;
  const { db, credentials } = llm;

  server.post(`${API}/projects`, async (request) => {
    // Everything is checked before the project is created, so a refusal leaves nothing behind.
    const params = paramsSchema.parse(request.body);
    const choice = choiceSchema.parse(request.body);
    selectModel(llm, choice);
    return db.transaction(() => {
      const project = createProject(db, dataDir, { title: projectTitle(params), topic: params.topic });
      startScript(scripts, project.id, params, choice);
      return { id: project.id };
    });
  });

  const projectId = (params: unknown) => getProject(db, idParams.parse(params).id).id;

  /** Another version, from the same request as last time. Earlier versions stay. */
  server.post(`${API}/projects/:id/script/generate`, async (request) => {
    const id = projectId(request.params);
    const previous = latestRun(scripts, id);
    if (!previous) throw new Error("This documentary has no script request to repeat");
    startScript(scripts, id, previous.params, { provider: previous.provider, model: previous.model });
    return { id };
  });
  server.post(`${API}/projects/:id/script/retry`, async (request) => {
    const id = projectId(request.params);
    retryScript(scripts, id);
    return { id };
  });
  server.post(`${API}/projects/:id/script/cancel`, async (request) => {
    const id = projectId(request.params);
    cancelScript(scripts, id);
    return { id };
  });

  server.put(`${API}/projects/:id/script`, async (request) => {
    const id = projectId(request.params);
    return { version: saveEdit(llm, id, request.body) };
  });
  server.get(`${API}/projects/:id/script.txt`, async (request, reply) => {
    const id = projectId(request.params);
    const asked = z.object({ version: z.coerce.number().int().optional() }).parse(request.query).version;
    const { text, version } = scriptToText(llm, id, asked);
    return reply
      .header("content-type", "text/plain; charset=utf-8")
      .header("content-disposition", `attachment; filename="script-v${version}.txt"`)
      .send(text);
  });
  server.post(`${API}/projects/:id/script/upload`, async (request) => {
    const id = projectId(request.params);
    const { version, text } = z.object({ version: z.number().int(), text: z.string().min(1).max(400_000) }).parse(request.body);
    return { version: saveText(llm, id, version, text) };
  });
  const versionBody = z.object({ version: z.number().int(), acknowledged: z.boolean().default(false) });
  server.post(`${API}/projects/:id/script/retell`, async (request) => {
    const id = projectId(request.params);
    const { wishes } = z.object({ wishes: z.string().trim().max(2000).default("") }).parse(request.body ?? {});
    startRetell(scripts, id, wishes);
    return {};
  });
  server.post(`${API}/projects/:id/script/factcheck`, async (request) => {
    const id = projectId(request.params);
    const { version } = versionBody.parse(request.body);
    const found = db.select().from(scriptVersions).where(eq(scriptVersions.projectId, id)).all();
    const chosen = found.find((v) => v.version === version);
    if (!chosen) throw new Error("Unknown version");
    startFactCheck(scripts, id, chosen.id);
    return { id };
  });
  server.post(`${API}/projects/:id/script/approve`, async (request) => {
    const id = projectId(request.params);
    const { version, acknowledged } = versionBody.parse(request.body);
    db.transaction(() => {
      const versionId = approveVersion(llm, id, version, acknowledged);
      startStagedPlan(llm, scripts.queue, id, versionId);
    }, { behavior: "immediate" });
    return { id };
  });

  const checking = (id: string, versionId: string) => {
    const latest = scripts.queue
      .list()
      .filter((j) => j.type === FACTCHECK_JOB && (j.payload as { projectId: string }).projectId === id)
      .at(-1);
    const running = latest?.status === "queued" || latest?.status === "running";
    const chapters = checkResults(scripts, id, versionId);
    const unchecked = chapters.filter((c) => c === null).length;
    return {
      running,
      error: latest?.status === "failed" && unchecked ? latest.lastError : null,
      chapters,
      costMicros: priceOrNull(() => factCheckEstimate(llm, unchecked)),
    };
  };

  server.get(`${API}/projects/:id/script`, async (request): Promise<ScriptPage> => {
    const project = getProject(db, idParams.parse(request.params).id);
    const asked = z.object({ version: z.coerce.number().int().optional() }).parse(request.query).version;
    const versions = db
      .select()
      .from(scriptVersions)
      .where(eq(scriptVersions.projectId, project.id))
      .orderBy(desc(scriptVersions.version))
      .all();
    const version = asked === undefined ? versions[0] : versions.find((v) => v.version === asked);
    const run = latestRun(scripts, project.id);
    const sourceRun = version?.runId ?? run?.id;

    const chapters = version
      ? db
          .select()
          .from(scriptChapters)
          .where(eq(scriptChapters.versionId, version.id))
          .orderBy(asc(scriptChapters.position))
          .all()
      : [];
    const sources = sourceRun
      ? db
          .select()
          .from(researchSources)
          .where(eq(researchSources.runId, sourceRun))
          .orderBy(asc(researchSources.position))
          .all()
      : [];
    const calls = db.select().from(aiCalls).where(eq(aiCalls.projectId, project.id)).all();
    const sum = (of: (call: (typeof calls)[number]) => number) => calls.reduce((total, c) => total + of(c), 0);
    const open = (c: (typeof calls)[number]) => c.status === "reserved" || c.status === "needs_review";

    return {
      project: { id: project.id, title: project.title, topic: project.topic },
      run: run ? describeRun(run, db) : null,
      check: version ? checking(project.id, version.id) : null,
      retelling: retelling(scripts, project.id),
      version: version
        ? {
            version: version.version,
            title: version.title,
            summary: version.summary,
            status: version.status,
            provider: version.provider,
            model: version.model,
            createdAt: version.createdAt,
            wordCount: version.wordCount,
            minutes: version.wordCount / WORDS_PER_MINUTE,
            chapters: chapters.map((c) => ({
              title: c.title,
              paragraphs: c.paragraphs,
              facts: c.facts as Fact[],
              notes: c.notes,
              wordCount: c.wordCount,
            })),
          }
        : null,
      versions: versions.map((v) => ({ version: v.version, wordCount: v.wordCount, createdAt: v.createdAt })),
      sources: sources.map((s) => ({
        ref: s.ref,
        title: s.title,
        url: s.url,
        publisher: s.publisher,
        category: s.category,
        publishedAt: s.publishedAt,
        retrievedAt: s.retrievedAt,
      })),
      usage: {
        calls: calls.length,
        inputTokens: sum((c) => c.inputTokens ?? 0),
        outputTokens: sum((c) => c.outputTokens ?? 0),
        costMicros: sum((c) => (open(c) ? 0 : (c.actualMicros ?? 0))),
        heldMicros: sum((c) => (open(c) ? c.reservedMicros : 0)),
      },
    };
  });

  server.post(`${API}/scripts/estimate`, async (request): Promise<EstimateInfo> => {
    const choice = choiceSchema.parse(request.body);
    const { chapters } = z.object({ chapters: z.number().int() }).parse(request.body);
    return {
      billing: selectModel(llm, choice).provider.billing,
      costMicros: estimateScript(llm, { topic: "estimate", chapters }, choice) ?? null,
    };
  });

  const research = (): ResearchSettingsInfo => ({
    contact: getContact(db) ?? "",
    tavilyKeySource: credentials.source("tavily", "TAVILY_API_KEY"),
    providers: scripts.search.map((p) => ({ name: p.name, ready: p.ready() })),
  });
  server.get(`${API}/settings/research`, async () => research());
  server.put(`${API}/settings/research`, async (request) => {
    setContact(db, researchSettingsSchema.parse(request.body).contact);
    return research();
  });
  server.put(`${API}/settings/research/tavily-key`, async (request) => {
    credentials.set("tavily", keyBody.parse(request.body).apiKey);
    return research();
  });
  server.delete(`${API}/settings/research/tavily-key`, async () => {
    credentials.remove("tavily");
    return research();
  });
}

function describeRun(run: NonNullable<ReturnType<typeof latestRun>>, db: ScriptDeps["llm"]["db"]): ScriptRunInfo {
  const state = run.state as RunState;
  const params = run.params as ScriptParams;
  const total = state.outline?.chapters.length ?? params.chapters;
  const done = state.chapters?.length ?? 0;
  const stage = !state.queries
    ? "Planning the research"
    : !state.researched
      ? "Searching for sources"
      : !state.outline
        ? "Planning the chapters"
        : done < total
          ? `Writing chapter ${done + 1} of ${total}`
          : "Saving";
  const { status, lastError } = run.job;
  return {
    status: status === "succeeded" ? "done" : status === "failed" || status === "cancelled" ? status : "writing",
    stage,
    chaptersDone: done,
    chaptersTotal: total,
    error: lastError,
    provider: run.provider,
    model: run.model,
    searchErrors: state.searchErrors ?? [],
    sourceCount: db.select().from(researchSources).where(eq(researchSources.runId, run.id)).all().length,
    discardedFacts: state.discardedFacts ?? 0,
  };
}
