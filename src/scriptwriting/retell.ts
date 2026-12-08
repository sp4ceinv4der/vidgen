// A new telling of a written documentary: the same researched facts in a different order, with a
// stronger opening and an ending that sums it up. It adds a draft version, which needs the
// owner's approval like any other.
//
// Planned first and then written a chapter at a time, like the first script: one answer holding a
// whole script is long enough for the connection to drop. Progress is kept with the job.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { jobs, scriptVersions } from "../db/schema.ts";
import type { JobQueue } from "../jobs/queue.ts";
import { NonRetryableError, type JobHandler, type JobResult } from "../jobs/worker.ts";
import { callStep, type LlmDeps } from "../services/llm.ts";
import { addVersion, versionsOf } from "./editing.ts";
import { chaptersOf } from "./factcheck.ts";
import { chapterSchema, countWords, type Fact } from "./model.ts";
import { ENDING, OPENING, SYSTEM } from "./prompts.ts";

export const RETELL_JOB = "script.retell";
const MAX_OUTPUT = 16_000;

const planSchema = z.object({
  title: z.string(),
  summary: z.string(),
  chapters: z.array(z.object({ title: z.string(), purpose: z.string(), facts: z.array(z.string()) })).min(1),
});

interface Payload {
  projectId: string;
  versionId: string;
  wishes: string;
  requestedAt: number;
  plan?: z.infer<typeof planSchema>;
  written?: z.infer<typeof chapterSchema>[];
}

export interface RetellDeps {
  queue: JobQueue;
  llm: LlmDeps;
}

/** The latest retelling of a project, for showing how far it is. */
export function retelling(deps: RetellDeps, projectId: string) {
  const job = deps.queue
    .list()
    .filter((j) => j.type === RETELL_JOB && (j.payload as Payload).projectId === projectId)
    .at(-1);
  if (!job) return null;
  const { plan, written } = job.payload as Payload;
  return {
    running: job.status === "queued" || job.status === "running",
    done: written?.length ?? 0,
    total: plan?.chapters.length ?? null,
    error: job.status === "failed" ? job.lastError : null,
  };
}

export function startRetell(deps: RetellDeps, projectId: string, wishes = ""): void {
  const latest = versionsOf(deps.llm.db, projectId)[0];
  if (!latest) throw new Error("There is no script to tell again");
  if (deps.queue.pending([RETELL_JOB], projectId) > 0) throw new Error("The script is already being told again");
  const payload: Payload = { projectId, versionId: latest.id, wishes, requestedAt: Date.now() };
  deps.queue.enqueue(RETELL_JOB, payload, { maxAttempts: 6 });
}

export function retellHandlers(deps: RetellDeps): Record<string, JobHandler> {
  const { db } = deps.llm;
  return {
    [RETELL_JOB]: async ({ job, signal, cancelRequested }): Promise<JobResult> => {
      if (cancelRequested) return { status: "cancelled" };
      const payload = job.payload as Payload;
      const { projectId, versionId, wishes, requestedAt, plan, written = [] } = payload;
      const from = db.select().from(scriptVersions).where(eq(scriptVersions.id, versionId)).get();
      if (!from) throw new NonRetryableError("This script version no longer exists");
      const chapters = chaptersOf(deps, versionId);
      const facts = new Map(chapters.flatMap((c) => c.facts as Fact[]).map((f) => [f.id, f]));
      const current = chapters.map((c) => `## ${c.title}\n${c.paragraphs.map((p) => `${p.text} [${p.facts.join(" ")}]`).join("\n")}`).join("\n\n");
      const listed = (list: Fact[]) => list.map((f) => `${f.id} [${f.kind}] ${f.statement}`).join("\n");
      const asked = wishes ? `\n\nThe owner asks: ${wishes}` : "";
      const save = (changes: Partial<Payload>): JobResult => {
        db.update(jobs).set({ payload: { ...payload, ...changes } }).where(eq(jobs.id, job.id)).run();
        return { status: "wait", delayMs: 0 };
      };
      const call = <T>(step: string, prompt: string, schema: z.ZodType<T>) =>
        callStep(deps.llm, {
          purpose: `retell:${job.id}:${step}`,
          projectId,
          system: SYSTEM,
          prompt,
          schema,
          maxOutputTokens: MAX_OUTPUT,
          signal,
          approvedAt: requestedAt,
        });

      if (!plan) {
        return save({
          plan: await call(
            "plan",
            `This documentary, "${from.title}", is already written:

${current}

Its facts:
${listed([...facts.values()])}

Tell it again as a new video on the same subject, with a noticeably different structure: open on
another moment, place or number, and put the story in another order with its own through-line.
Now only plan it: a title, a one-line summary, and 4 to 7 chapters. For each chapter give its
purpose (the question it answers and the question it leaves open) and the ids of the facts it
uses. The first chapter opens on the most surprising of them; the last is the conclusion, which
answers the opening and sums up the whole story.${asked}`,
            planSchema,
          ),
        });
      }

      const index = written.length;
      const chapter = plan.chapters[index];
      if (chapter) {
        const last = index === plan.chapters.length - 1;
        // The conclusion sums up, so it may restate what any chapter established.
        const available = last ? [...facts.values()] : chapter.facts.flatMap((id) => facts.get(id) ?? []);
        const role = last ? `This is the conclusion. ${ENDING}` : index === 0 ? OPENING : "Answer this chapter's question and raise the next.";
        const answer = await call(
          `chapter:${index}`,
          `A documentary is being told again, in a new order. The version it replaces:

${current}

The new telling is called "${plan.title}". Its chapters:
${plan.chapters.map((c, i) => `${i + 1}. ${c.title}: ${c.purpose}`).join("\n")}

Written so far:
${written.flatMap((c) => c.paragraphs.map((p) => p.text)).join("\n") || "(nothing yet)"}

Facts you may state here:
${listed(available)}

Write chapter ${index + 1}, "${chapter.title}", about ${Math.round(from.wordCount / plan.chapters.length)} words, to be spoken aloud,
in the language of the version it replaces, sentences under 40 words. ${role}
State only the facts listed, and keep what is estimated, disputed or hypothetical sounding so.
Where a sentence of the replaced version still fits, keep it word for word, so that its pictures
and recording can be used again; but never repeat a sentence already written. For each paragraph
list the ids of the facts it states. In productionNotes, suggest what could be shown.${asked}`,
          chapterSchema,
        );
        return save({ written: [...written, answer] });
      }

      const told = written.map((answer, i) => {
        const paragraphs = answer.paragraphs
          .filter((p) => p.text.trim())
          .map((p) => ({ text: p.text.trim(), facts: p.facts.filter((id) => facts.has(id)) }));
        return {
          title: plan.chapters[i]!.title,
          paragraphs,
          facts: [...new Set(paragraphs.flatMap((p) => p.facts))].map((id) => facts.get(id)!),
          notes: answer.productionNotes,
          wordCount: paragraphs.reduce((sum, p) => sum + countWords(p.text), 0),
        };
      });
      const filled = told.filter((c) => c.paragraphs.length);
      if (!filled.length) throw new NonRetryableError("The new telling came back empty. Try again.");
      try {
        addVersion(deps.llm, projectId, from.version, plan.title || from.title, filled, plan.summary);
      } catch (error) {
        throw new NonRetryableError((error as Error).message);
      }
      return { status: "done" };
    },
  };
}
