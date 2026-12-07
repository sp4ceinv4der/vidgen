// Writes a script as a job, one saved stage at a time: search plan, research, outline, then each
// chapter. An interrupted or retried run continues after the last finished stage.
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, like } from "drizzle-orm";
import type { z } from "zod";
import { aiCalls, projects, researchSources, scriptChapters, scriptRuns, scriptVersions } from "../db/schema.ts";
import type { JobQueue } from "../jobs/queue.ts";
import { NonRetryableError, type JobHandler, type JobResult } from "../jobs/worker.ts";
import { BudgetExceededError } from "../pricing/budget.ts";
import { LlmError } from "../providers/llm/types.ts";
import type { SearchProvider } from "../providers/search/types.ts";
import { gatherSources, quoteAppears } from "../research/research.ts";
import { callModel, estimateCall, selectModel, type LlmDeps } from "../services/llm.ts";
import {
  chapterSchema,
  countWords,
  outlineSchema,
  paramsSchema,
  planSchema,
  WORDS_PER_MINUTE,
  type Chapter,
  type Outline,
  type ScriptParams,
} from "./model.ts";
import { chapterPrompt, outlinePrompt, planPrompt, SYSTEM } from "./prompts.ts";

export const SCRIPT_JOB = "script.generate";

export interface ScriptDeps {
  queue: JobQueue;
  llm: LlmDeps;
  search: SearchProvider[];
}

export interface RunState {
  queries?: string[];
  researched?: boolean;
  searchErrors?: string[];
  outline?: Outline;
  discardedFacts?: number;
  chapters?: Chapter[];
}

// Output limits include the model's thinking.
const LIMITS = { plan: 8_000, outline: 32_000, chapter: 16_000 };

export interface Choice {
  provider?: string;
  model?: string;
}

/** The most the calls of a run should cost; undefined when the model has no price. */
export function estimateScript(llm: LlmDeps, input: unknown, choice: Choice = {}): number | undefined {
  const { chapters } = paramsSchema.parse(input);
  const of = (inputCharacters: number, maxOutputTokens: number) =>
    estimateCall(llm, { ...choice, inputCharacters, maxOutputTokens });
  const parts = [of(2_000, LIMITS.plan), of(160_000, LIMITS.outline), of(14_000, LIMITS.chapter)];
  if (parts.some((part) => part === undefined)) return undefined;
  const [plan, outline, chapter] = parts as number[];
  return plan! + outline! + chapter! * chapters;
}

export function latestRun(deps: ScriptDeps, projectId: string) {
  const run = deps.llm.db
    .select()
    .from(scriptRuns)
    .where(eq(scriptRuns.projectId, projectId))
    .orderBy(desc(scriptRuns.createdAt))
    .limit(1)
    .get();
  return run && { ...run, job: deps.queue.get(run.jobId)! };
}

export function startScript(deps: ScriptDeps, projectId: string, input: unknown, choice: Choice = {}) {
  const params = paramsSchema.parse(input);
  const { provider, model } = selectModel(deps.llm, choice);
  const status = latestRun(deps, projectId)?.job.status;
  if (status === "queued" || status === "running") {
    throw new Error("A script is already being written for this documentary");
  }
  const id = randomUUID();
  return deps.llm.db.transaction(() => {
    const job = deps.queue.enqueue(SCRIPT_JOB, { projectId, runId: id }, { maxAttempts: 6 });
    return deps.llm.db
      .insert(scriptRuns)
      .values({ id, projectId, jobId: job.id, params, provider: provider.id, model, state: {}, createdAt: Date.now() })
      .returning()
      .get();
  });
}

/** An explicit request from the owner, so it may repeat a call that was possibly charged. */
export function retryScript(deps: ScriptDeps, projectId: string): void {
  const run = latestRun(deps, projectId);
  if (!run || (run.job.status !== "failed" && run.job.status !== "cancelled")) {
    throw new Error("There is nothing to try again");
  }
  deps.llm.db.update(scriptRuns).set({ retryApprovedAt: Date.now() }).where(eq(scriptRuns.id, run.id)).run();
  deps.queue.reopen(run.jobId);
}

export function cancelScript(deps: ScriptDeps, projectId: string): void {
  const run = latestRun(deps, projectId);
  if (!run || !deps.queue.cancel(run.jobId)) throw new Error("No script is being written");
}

type Run = typeof scriptRuns.$inferSelect;

async function ask<T>(
  deps: ScriptDeps,
  run: Run,
  step: string,
  call: { prompt: string; schema: z.ZodType<T>; maxOutputTokens: number; signal: AbortSignal },
): Promise<T> {
  const purpose = `script:${run.id}:${step}`;
  // A call left unfinished by a crash may have been charged; do not send it again by itself.
  const unsettled = deps.llm.db
    .select()
    .from(aiCalls)
    .where(
      and(
        eq(aiCalls.purpose, purpose),
        eq(aiCalls.billing, "per_token"),
        inArray(aiCalls.status, ["reserved", "needs_review"]),
        gt(aiCalls.createdAt, run.retryApprovedAt ?? 0),
      ),
    )
    .get();
  if (unsettled) {
    throw new NonRetryableError("An earlier paid call for this step may have been charged. Choose Try again to repeat it.");
  }
  try {
    const result = await callModel(deps.llm, {
      ...call,
      system: SYSTEM,
      purpose,
      projectId: run.projectId,
      provider: run.provider,
      model: run.model,
    });
    return result.data;
  } catch (error) {
    if (error instanceof LlmError && error.retryable && error.billed === "no") throw error;
    if (error instanceof LlmError || error instanceof BudgetExceededError) throw new NonRetryableError(error.message);
    throw error;
  }
}

export function scriptHandlers(deps: ScriptDeps): Record<string, JobHandler> {
  const { db } = deps.llm;
  return {
    [SCRIPT_JOB]: async ({ job, signal, cancelRequested }): Promise<JobResult> => {
      if (cancelRequested) return { status: "cancelled" };
      const { runId } = job.payload as { runId: string };
      const run = db.select().from(scriptRuns).where(eq(scriptRuns.id, runId)).get();
      if (!run) throw new NonRetryableError("This script run no longer exists");
      const params: ScriptParams = paramsSchema.parse(run.params);
      const state = run.state as RunState;
      const save = (changes: RunState): JobResult => {
        db.update(scriptRuns).set({ state: { ...state, ...changes } }).where(eq(scriptRuns.id, run.id)).run();
        return { status: "wait", delayMs: 0 };
      };

      if (!state.queries) {
        const plan = await ask(deps, run, "plan", {
          prompt: planPrompt(params),
          schema: planSchema,
          maxOutputTokens: LIMITS.plan,
          signal,
        });
        return save({ queries: [params.topic, ...plan.queries].slice(0, 12) });
      }

      if (!state.researched) {
        const found = await gatherSources(deps.search, state.queries, signal);
        if (found.sources.length < 3) {
          throw new Error(`Research found only ${found.sources.length} sources. ${found.errors.join("; ")}`);
        }
        db.transaction(() => {
          db.delete(researchSources).where(eq(researchSources.runId, run.id)).run();
          found.sources.forEach((source, position) => {
            db.insert(researchSources)
              .values({
                ...source,
                id: randomUUID(),
                runId: run.id,
                position,
                ref: `S${position + 1}`,
                publishedAt: source.publishedAt ?? null,
                retrievedAt: Date.now(),
              })
              .run();
          });
        });
        return save({ researched: true, searchErrors: found.errors });
      }

      if (!state.outline) {
        const material = db
          .select()
          .from(researchSources)
          .where(eq(researchSources.runId, run.id))
          .orderBy(asc(researchSources.position))
          .all();
        const draft = await ask(deps, run, "outline", {
          prompt: outlinePrompt(params, material),
          schema: outlineSchema,
          maxOutputTokens: LIMITS.outline,
          signal,
        });
        const text = new Map(material.map((s) => [s.ref, s.text]));
        let discarded = 0;
        const outline: Outline = {
          ...draft,
          chapters: draft.chapters.map((chapter, c) => ({
            ...chapter,
            facts: chapter.facts
              .filter((fact) => {
                const supported = quoteAppears(fact.quote, text.get(fact.source) ?? "");
                if (!supported) discarded++;
                return supported;
              })
              .map((fact, f) => ({ ...fact, id: `F${c + 1}.${f + 1}` })),
          })),
        };
        if (outline.chapters.flatMap((c) => c.facts).length < 5) {
          throw new NonRetryableError("Too few facts could be matched to the sources. Try a narrower or different topic.");
        }
        return save({ outline, discardedFacts: discarded, chapters: [] });
      }

      const chapters = state.chapters ?? [];
      const index = chapters.length;
      if (index < state.outline.chapters.length) {
        const planned = state.outline.chapters[index]!;
        const written = await ask(deps, run, `chapter-${index + 1}`, {
          prompt: chapterPrompt(
            params,
            state.outline,
            index,
            chapters.at(-1)?.paragraphs.at(-1)?.text ?? "",
            Math.round((params.minutes * WORDS_PER_MINUTE) / state.outline.chapters.length),
          ),
          schema: chapterSchema,
          maxOutputTokens: LIMITS.chapter,
          signal,
        });
        const known = new Set(planned.facts.map((f) => f.id));
        const chapter: Chapter = {
          title: planned.title,
          facts: planned.facts,
          notes: written.productionNotes,
          paragraphs: written.paragraphs.map((p) => ({ text: p.text, facts: p.facts.filter((id) => known.has(id)) })),
        };
        return save({ chapters: [...chapters, chapter] });
      }

      saveVersion(deps, run, state.outline, chapters);
      return { status: "done" };
    },
  };
}

const wordsIn = (chapter: Chapter) => chapter.paragraphs.reduce((sum, p) => sum + countWords(p.text), 0);

/** Adds a version; earlier ones are never changed. Safe to repeat for the same run. */
function saveVersion(deps: ScriptDeps, run: Run, outline: Outline, chapters: Chapter[]): void {
  const { db } = deps.llm;
  db.transaction(
    () => {
      if (db.select().from(scriptVersions).where(eq(scriptVersions.runId, run.id)).get()) return;
      const last = db
        .select()
        .from(scriptVersions)
        .where(eq(scriptVersions.projectId, run.projectId))
        .orderBy(desc(scriptVersions.version))
        .limit(1)
        .get();
      const answered = db
        .select()
        .from(aiCalls)
        .where(and(like(aiCalls.purpose, `script:${run.id}:chapter-%`), eq(aiCalls.status, "succeeded")))
        .get();
      const id = randomUUID();
      db.insert(scriptVersions)
        .values({
          id,
          projectId: run.projectId,
          runId: run.id,
          version: (last?.version ?? 0) + 1,
          title: outline.title,
          summary: outline.summary,
          status: "draft",
          provider: run.provider,
          model: answered?.model ?? run.model,
          wordCount: chapters.reduce((sum, c) => sum + wordsIn(c), 0),
          createdAt: Date.now(),
        })
        .run();
      chapters.forEach((chapter, position) => {
        db.insert(scriptChapters)
          .values({ id: randomUUID(), versionId: id, position, ...chapter, wordCount: wordsIn(chapter) })
          .run();
      });
      db.update(projects).set({ title: outline.title }).where(eq(projects.id, run.projectId)).run();
    },
    { behavior: "immediate" },
  );
}
