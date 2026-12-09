import { randomUUID } from "node:crypto";
import { rename, stat } from "node:fs/promises";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { assets, generations } from "../db/schema.ts";
import type { JobQueue } from "../jobs/queue.ts";
import { NonRetryableError, type JobContext, type JobHandler, type JobResult } from "../jobs/worker.ts";
import { addMedia, type Media } from "../media/library.ts";
import { projectRelativePath, toAbsolute } from "../paths.ts";
import { probe } from "../production/compose.ts";
import { BudgetExceededError, getVideoSettings, reserveBudget } from "../pricing/budget.ts";
import { toMicros, type PriceBook } from "../pricing/pricing.ts";
import type { ProviderRegistry } from "../providers/registry.ts";
import { selectModel } from "../providers/select.ts";
import { ProviderError, videoRequestSchema, type VideoRequest } from "../providers/types.ts";
import { getProject } from "./projects.ts";

export const VIDEO_JOB = "video.generate";
/**
 * The same work, for clips the owner has already confirmed in the interface, which sends them
 * itself. Clips queued from the command line wait for `work`.
 */
export const VIDEO_SEND_JOB = "video.send";

/** How long to wait for a provider before stopping; the job can be retried to ask again. */
const GIVE_UP_MS = 30 * 60_000;

const payloadSchema = z.object({ generationId: z.string() });

export interface GenerationDeps {
  db: Db;
  dataDir: string;
  queue: JobQueue;
  registry: ProviderRegistry;
  prices: PriceBook;
  pollMs?: number;
  log?: (message: string) => void;
}

/** Validates, picks a model, records the estimate and queues the work. Nothing is billed here. */
export async function requestVideo(
  deps: GenerationDeps,
  projectId: string,
  input: VideoRequest,
  wanted: { provider?: string; model?: string } = {},
  jobType: typeof VIDEO_JOB | typeof VIDEO_SEND_JOB = VIDEO_JOB,
) {
  getProject(deps.db, projectId);
  const request = videoRequestSchema.parse(input);
  const { provider, model, estimate } = await selectModel(deps.registry, deps.prices, request, wanted);
  const generationId = randomUUID();

  return deps.db.transaction(() => {
    const generation = deps.db
      .insert(generations)
      .values({
        id: generationId,
        projectId,
        provider: provider.id,
        model,
        simulated: provider.simulated,
        request,
        status: "planned",
        estimatedMicros: estimate.micros,
        createdAt: Date.now(),
      })
      .returning()
      .get();
    // Extra attempts ride out provider outages; backoff is capped at five minutes.
    const job = deps.queue.enqueue(
      jobType,
      { generationId, projectId },
      { idempotencyKey: `video:${generationId}`, maxAttempts: 8 },
    );
    return { generation, job };
  }, { behavior: "immediate" });
}

/**
 * Each run advances the generation by one step and records it before going on,
 * so a restart resumes instead of paying for the same clip twice.
 */
export function videoJobHandler(deps: GenerationDeps): JobHandler {
  const pollMs = deps.pollMs ?? 10_000;

  return async ({ job, signal, cancelRequested }: JobContext): Promise<JobResult> => {
    const { generationId } = payloadSchema.parse(job.payload);
    const generation = deps.db.select().from(generations).where(eq(generations.id, generationId)).get();
    if (!generation) throw new NonRetryableError(`Unknown generation ${generationId}`);
    const provider = deps.registry.get(generation.provider);
    const update = (values: Partial<typeof generations.$inferInsert>) =>
      deps.db.update(generations).set(values).where(eq(generations.id, generationId)).run();

    if (generation.status === "succeeded") return { status: "done" };

    if (generation.status === "submitting") {
      // The process stopped between sending the request and saving the provider's id.
      const error = "Submission outcome unknown; check the provider before retrying";
      update({ status: "needs_review", error });
      throw new NonRetryableError(error);
    }

    if (cancelRequested) {
      if (generation.status === "submitted" && generation.providerJobId) {
        // The reservation stays: the provider may still bill cancelled work.
        await provider.cancel?.(generation.providerJobId);
      }
      update({ status: "cancelled", completedAt: Date.now() });
      return { status: "cancelled" };
    }

    if (generation.status === "planned") {
      try {
        const { warning } = reserveBudget(deps.db, generationId);
        if (warning) deps.log?.(`warning: ${warning}`);
      } catch (error) {
        if (!(error instanceof BudgetExceededError)) throw error;
        update({ error: error.message });
        throw new NonRetryableError(error.message);
      }

      try {
        const request = videoRequestSchema.parse(generation.request);
        const { jobId } = await provider.generate(generation.model, request, { idempotencyKey: generationId });
        update({ status: "submitted", providerJobId: jobId, submittedAt: Date.now(), error: null });
        return { status: "wait", delayMs: pollMs };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof ProviderError && error.accepted === "no") {
          const retry = error.retryable && job.attempts < job.maxAttempts;
          update({ status: retry ? "planned" : "failed", reservedMicros: 0, error: message });
          if (retry) throw error;
          throw new NonRetryableError(message);
        }
        update({ status: "needs_review", error: message });
        throw new NonRetryableError(message);
      }
    }

    if (generation.status !== "submitted" || !generation.providerJobId) {
      throw new NonRetryableError(`Generation is ${generation.status}`);
    }

    const result = await provider.getStatus(generation.providerJobId);
    if (result.state === "running") {
      if (Date.now() - (generation.submittedAt ?? 0) > GIVE_UP_MS) {
        throw new NonRetryableError("The provider has not finished; retry this job later to ask again");
      }
      return { status: "wait", delayMs: pollMs };
    }
    const actualMicros = result.costUsd === undefined ? null : toMicros(result.costUsd);

    if (result.state === "failed") {
      update({ status: "failed", actualMicros, error: result.error, completedAt: Date.now() });
      throw new NonRetryableError(result.error);
    }

    // Download errors are retried; the generation stays "submitted", so nothing is resubmitted.
    const relativePath = projectRelativePath(generation.projectId, "assets", `${generationId}.mp4`);
    const finalPath = toAbsolute(deps.dataDir, relativePath);
    const partialPath = `${finalPath}.part`;
    const { mimeType } = await provider.download(generation.providerJobId, partialPath, signal);
    const info = await probe(partialPath);
    if (!info.streams.some((s) => s.codec_type === "video") || !(Number(info.format.duration) > 0)) {
      throw new Error("The downloaded file is not a playable video");
    }
    await rename(partialPath, finalPath);
    const { size } = await stat(finalPath);

    deps.db.transaction(() => {
      deps.db
        .insert(assets)
        .values({
          id: randomUUID(),
          projectId: generation.projectId,
          generationId,
          kind: "video",
          relativePath,
          mimeType,
          sizeBytes: size,
          createdAt: Date.now(),
        })
        .run();
      update({ status: "succeeded", actualMicros, reviewStatus: "needs_review", completedAt: Date.now(), error: null });
    });
    return { status: "done" };
  };
}

export function listClips(db: Db, projectId: string) {
  return db
    .select({ generation: generations, file: assets.relativePath })
    .from(generations)
    .leftJoin(assets, eq(assets.generationId, generations.id))
    .where(eq(generations.projectId, projectId))
    .orderBy(asc(generations.createdAt))
    .all();
}

/**
 * Approving copies the clip into the media library, labelled as generated; until then no video
 * can use it. A rejected clip is used again only if the owner picks it, which approves it.
 */
export async function reviewClip(
  deps: { db: Db; dataDir: string },
  generationId: string,
  verdict: "approved" | "rejected",
  note?: string,
  /** An approved clip this one takes the place of, so it does not count against the limit. */
  replacing?: string,
): Promise<Media | undefined> {
  const generation = deps.db.select().from(generations).where(eq(generations.id, generationId)).get();
  if (!generation) throw new Error(`Unknown generation ${generationId}`);
  const asset = deps.db.select().from(assets).where(eq(assets.generationId, generationId)).get();
  if (generation.status !== "succeeded" || !asset) throw new Error("Only a finished clip can be reviewed");
  const record = () =>
    deps.db
      .update(generations)
      .set({ reviewStatus: verdict, reviewNote: note ?? null })
      .where(eq(generations.id, generationId))
      .run();
  if (verdict === "rejected") {
    record();
    return undefined;
  }

  if (generation.simulated) throw new Error("Simulated clips are placeholders and cannot be used in a video");
  const { maxApprovedClipsPerProject } = getVideoSettings(deps.db);
  const approved = deps.db
    .select()
    .from(generations)
    .where(and(eq(generations.projectId, generation.projectId), eq(generations.reviewStatus, "approved")))
    .all()
    .filter((g) => g.id !== generationId && g.id !== replacing).length;
  if (approved >= maxApprovedClipsPerProject) {
    throw new Error(`This documentary already has ${approved} approved AI clips, the most allowed. You can raise the limit in Settings.`);
  }
  const { prompt } = videoRequestSchema.parse(generation.request);
  const item = await addMedia(deps, toAbsolute(deps.dataDir, asset.relativePath), {
    origin: "generated",
    licence: "ai-generated",
    credit: `Generated with ${generation.model}`,
    description: prompt,
    generationId,
  });
  record();
  return item;
}
