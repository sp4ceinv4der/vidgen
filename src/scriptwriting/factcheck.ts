// Claim-level fact-checking: each chapter's narration is compared with the passages its facts
// were taken from. Results are keyed by what was checked, so an unchanged chapter of a later
// version stays checked and an edited one does not.
import { createHash } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { factChecks, researchSources, scriptChapters, scriptVersions } from "../db/schema.ts";
import type { JobQueue } from "../jobs/queue.ts";
import { NonRetryableError, type JobHandler, type JobResult } from "../jobs/worker.ts";
import { callStep, estimateCall, type LlmDeps } from "../services/llm.ts";
import type { Fact } from "./model.ts";
import { SYSTEM } from "./prompts.ts";

export const FACTCHECK_JOB = "script.factcheck";

export const VERDICTS = ["unsupported", "overstated", "contradicted", "weak_source"] as const;

const answerSchema = z.object({
  issues: z.array(
    z.object({
      paragraph: z.number().int(),
      sentence: z.string(),
      verdict: z.enum(VERDICTS),
      explanation: z.string(),
      suggestion: z.string(),
    }),
  ),
});

export type Issue = z.infer<typeof answerSchema>["issues"][number];

const MAX_OUTPUT = 16_000;
const PASSAGE_CHARACTERS = 700;

export interface FactCheckDeps {
  queue: JobQueue;
  llm: LlmDeps;
}

type ChapterRow = typeof scriptChapters.$inferSelect;

export function chapterKey(projectId: string, chapter: Pick<ChapterRow, "paragraphs" | "facts">): string {
  const checked = [
    projectId,
    chapter.paragraphs.map((p) => [p.text, p.facts]),
    (chapter.facts as Fact[]).map((f) => [f.id, f.statement, f.quote]),
  ];
  return createHash("sha256").update(JSON.stringify(checked)).digest("hex").slice(0, 32);
}

export function chaptersOf(deps: { llm: LlmDeps }, versionId: string): ChapterRow[] {
  return deps.llm.db
    .select()
    .from(scriptChapters)
    .where(eq(scriptChapters.versionId, versionId))
    .orderBy(asc(scriptChapters.position))
    .all();
}

/** Per chapter, its issues, or null while it has not been checked as it now reads. */
export function checkResults(deps: { llm: LlmDeps }, projectId: string, versionId: string): (Issue[] | null)[] {
  return chaptersOf(deps, versionId).map((chapter) => {
    const row = deps.llm.db.select().from(factChecks).where(eq(factChecks.key, chapterKey(projectId, chapter))).get();
    return row ? (row.issues as Issue[]) : null;
  });
}

/** The part of a source around the quote, so the checker sees its context. */
function passage(text: string, quote: string): string {
  const squash = (value: string) => value.replace(/\s+/g, " ").toLowerCase();
  const flat = text.replace(/\s+/g, " ");
  const at = squash(text).indexOf(squash(quote).slice(0, 60));
  const from = Math.max(0, (at < 0 ? 0 : at) - PASSAGE_CHARACTERS / 2);
  return flat.slice(from, from + PASSAGE_CHARACTERS + quote.length).replace(/<\/?source/gi, "");
}

function prompt(chapter: ChapterRow, sources: Map<string, { publisher: string; category: string; text: string }>): string {
  const facts = (chapter.facts as Fact[])
    .map((fact) => {
      const source = sources.get(fact.source);
      return `<source fact="${fact.id}" publisher="${source?.publisher ?? "unknown"}" kind="${source?.category ?? "unknown"}">
${passage(source?.text ?? "", fact.quote)}
</source>
${fact.id} [${fact.kind}] ${fact.statement}`;
    })
    .join("\n\n");
  const narration = chapter.paragraphs.map((p, i) => `${i + 1}. [${p.facts.join(", ")}] ${p.text}`).join("\n");
  return `${facts || "(This chapter lists no facts.)"}

Narration of the chapter, numbered by paragraph, with the facts each paragraph claims to rest on:
${narration}

Fact-check this narration against the source passages above, and nothing else. Report every
sentence that makes a factual claim which is:
- unsupported: no passage says it (including any added number, date, name or cause);
- overstated: the passage says something weaker, narrower or less certain;
- contradicted: a passage says otherwise;
- weak_source: supported only by a source too weak for how important the claim is.
Copy the sentence exactly. Explain in one or two plain sentences, and suggest a corrected
wording that the passages do support, or an empty string if it should be cut. Do not report
introductions, questions, transitions or opinions that are presented as such. Report no issue
for a sentence that is supported.`;
}

export const factCheckEstimate = (llm: LlmDeps, chapters: number) => {
  const one = estimateCall(llm, { inputCharacters: 20_000, maxOutputTokens: MAX_OUTPUT });
  return one === undefined ? undefined : one * chapters;
};

export function startFactCheck(deps: FactCheckDeps, projectId: string, versionId: string): void {
  if (deps.queue.pending([FACTCHECK_JOB], projectId) > 0) throw new Error("The facts are already being checked");
  deps.queue.enqueue(FACTCHECK_JOB, { projectId, versionId, requestedAt: Date.now() }, { maxAttempts: 4 });
}

export function factCheckHandlers(deps: FactCheckDeps): Record<string, JobHandler> {
  const { db } = deps.llm;
  return {
    [FACTCHECK_JOB]: async ({ job, signal, cancelRequested }): Promise<JobResult> => {
      if (cancelRequested) return { status: "cancelled" };
      const { projectId, versionId, requestedAt } = job.payload as {
        projectId: string;
        versionId: string;
        requestedAt: number;
      };
      const version = db.select().from(scriptVersions).where(eq(scriptVersions.id, versionId)).get();
      if (!version) throw new NonRetryableError("This script version no longer exists");
      const results = checkResults(deps, projectId, versionId);
      const next = results.indexOf(null);
      if (next < 0) return { status: "done" };

      const chapter = chaptersOf(deps, versionId)[next]!;
      const sources = new Map(
        db
          .select()
          .from(researchSources)
          .where(eq(researchSources.runId, version.runId ?? ""))
          .all()
          .map((s) => [s.ref, s]),
      );
      const key = chapterKey(projectId, chapter);
      const answer = await callStep(deps.llm, {
        purpose: `factcheck:${key}`,
        projectId,
        system: SYSTEM,
        prompt: prompt(chapter, sources),
        schema: answerSchema,
        maxOutputTokens: MAX_OUTPUT,
        signal,
        approvedAt: requestedAt,
      });
      db.insert(factChecks)
        .values({ key, projectId, issues: answer.issues, createdAt: Date.now() })
        .onConflictDoNothing()
        .run();
      return { status: "wait", delayMs: 0 };
    },
  };
}
