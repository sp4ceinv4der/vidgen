import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { appendFile, copyFile, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, eq, notInArray } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { assets, jobs, media, projects, renders, scenes } from "../db/schema.ts";
import type { Job, JobQueue } from "../jobs/queue.ts";
import { NonRetryableError, type JobContext, type JobHandler, type JobResult } from "../jobs/worker.ts";
import { resolveMedia } from "../media/library.ts";
import { describeAnimation, findInstance, findReusable, obtainAnimation, recordUsage } from "../library/animations.ts";
import { createProjectFolders, libraryRelativePath, projectRelativePath, toAbsolute } from "../paths.ts";
import type { SceneRenderer } from "../render/renderer.ts";
import { visualSchema } from "../render/templates.ts";
import { narrate, SENTENCE_GAP_SECONDS, type SentenceTiming } from "../tts/narration.ts";
import type { TtsEngine } from "../tts/types.ts";
import {
  countFrames,
  mux,
  type Music,
  probe,
  renderSegment,
  segmentFrames,
  writeNarrationTrack,
  writeSegmentList,
  type SegmentSpec,
} from "./compose.ts";
import { production } from "./config.ts";
import { describeVideo } from "./publish.ts";
import { findLookalikes, measureSound, reviewProduction, type Measured } from "./quality.ts";
import { makeShorts, readShorts, SHORTS_VERSION, type MadeShort, type OwnerShort, type ShortSettings } from "./shorts.ts";
import { estimateVideoBytes, hasMemoryForAnotherStep, removeStalePartials, requireDiskSpace, trackRender } from "./resources.ts";
import { scriptSchema, type Scene, type Script } from "./script.ts";
import { buildTimeline, toSrt, type SceneAudio, type Timeline } from "./timeline.ts";

export const PRODUCTION_JOB = "production.run";
export const NARRATION_JOB = "narration.generate";
export const RENDER_JOB = "scene.render";
export const SEGMENT_JOB = "video.segment";
export const COMPOSE_JOB = "video.compose";
export const SHORTS_JOB = "video.shorts";
const STEP_TYPES = [NARRATION_JOB, RENDER_JOB, SEGMENT_JOB, COMPOSE_JOB, SHORTS_JOB];
export const PRODUCTION_TYPES = [PRODUCTION_JOB, ...STEP_TYPES];
const JOB_TYPES = PRODUCTION_TYPES;
/** Steps that may run several at a time: each works on its own files in its own processes. */
export const PARALLEL_TYPES = [RENDER_JOB, SEGMENT_JOB];
const SEGMENT_VERSION = 3;
const COMPOSE_VERSION = 4;

const outputSchema = z.object({
  width: z.number().int().min(320).max(3840).multipleOf(2),
  height: z.number().int().min(180).max(2160).multipleOf(2),
  fps: z.number().int().min(10).max(60),
});

export type OutputSettings = z.infer<typeof outputSchema>;

const runSchema = z.object({ projectId: z.string(), script: scriptSchema, output: outputSchema });
type Run = z.infer<typeof runSchema>;

// Step jobs carry only what they need, so a long script is not copied into every job.
const stepSchema = z.object({ projectId: z.string(), sceneId: z.string() });
const narrationJobSchema = stepSchema.extend({ voice: scriptSchema.shape.voice, narration: z.array(z.string()), spoken: z.array(z.string()).optional() });
const renderJobSchema = stepSchema.extend({
  description: z.string(),
  tags: z.array(z.string()),
  visual: visualSchema,
  sentenceStarts: z.array(z.number()),
  output: outputSchema.extend({ frames: z.number().int().positive() }),
});
const clipSchema = z.object({ file: z.string(), frames: z.number().int().positive() });
const segmentSpecSchema = z.object({
  fps: z.number(),
  transitionFrames: z.number().int(),
  transition: z.enum(["fade", "dip", "wipe", "lay"]),
  previous: clipSchema.optional(),
  clip: clipSchema,
  last: z.boolean(),
});
const segmentJobSchema = stepSchema.extend({
  key: z.string(),
  size: outputSchema.pick({ width: true, height: true }),
  spec: segmentSpecSchema,
});

const shortsJobSchema = z.object({ projectId: z.string(), videoKey: z.string(), video: z.string(), run: runSchema });

const narrationMetadata = z.object({
  audioSeconds: z.number().positive(),
  sentences: z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })),
  generationMs: z.number(),
});

export interface ProductionDeps {
  db: Db;
  dataDir: string;
  queue: JobQueue;
  tts: TtsEngine;
  renderer: SceneRenderer;
  log?: (message: string) => void;
}

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

/** What the clip of each footage scene shows, from the library, for the repeat check. */
function footageDescriptions(db: Db, script: Script): Map<string, string> {
  const described = new Map<string, string>();
  for (const scene of script.scenes) {
    if (scene.visual.template !== "clip") continue;
    const source = scene.visual.source.replace(/^library\//, "");
    const item = db.select().from(media).where(eq(media.relativePath, `library/${source}`)).get();
    if (item) described.set(scene.id, item.description);
  }
  return described;
}

async function logLine(deps: ProductionDeps, projectId: string, message: string): Promise<void> {
  deps.log?.(message);
  const file = toAbsolute(deps.dataDir, projectRelativePath(projectId, "reports", "production.log"));
  await appendFile(file, `${new Date().toISOString()} ${message}\n`);
}

// Cache keys: each covers every input of its artifact.

const narrationKey = (deps: ProductionDeps, voice: Script["voice"], narration: string[], spoken?: string[]) =>
  hash([deps.tts.id, voice, narration, SENTENCE_GAP_SECONDS, ...(spoken ? [spoken] : [])]);

const narrationPath = (projectId: string, sceneId: string, key: string) =>
  projectRelativePath(projectId, "audio", `${sceneId}-${key}.wav`);

/** The recorded file, provided it is still there at its recorded size. */
function findAsset(deps: ProductionDeps, relativePath: string) {
  const asset = deps.db.select().from(assets).where(eq(assets.relativePath, relativePath)).get();
  if (!asset) return undefined;
  const file = toAbsolute(deps.dataDir, relativePath);
  return existsSync(file) && statSync(file).size === asset.sizeBytes ? asset : undefined;
}

function sceneAudio(deps: ProductionDeps, run: Run): (SceneAudio & { path: string; key: string })[] | undefined {
  const result = run.script.scenes.map((scene) => {
    // The closing card says nothing.
    if (!scene.narration.length) {
      return { id: scene.id, audioSeconds: 0, sentences: [], leadSeconds: scene.leadSeconds, path: "", key: "silent" };
    }
    const key = narrationKey(deps, run.script.voice, scene.narration, scene.spoken);
    const asset = findAsset(deps, narrationPath(run.projectId, scene.id, key));
    if (!asset) return undefined;
    const { audioSeconds, sentences } = narrationMetadata.parse(asset.metadata);
    return { id: scene.id, audioSeconds, sentences, leadSeconds: scene.leadSeconds, path: asset.relativePath, key };
  });
  return result.every((r) => r !== undefined) ? result : undefined;
}

/** The library animation each scene needs, given the measured narration. */
function renderPlan(deps: ProductionDeps, run: Run, timeline: Timeline) {
  return run.script.scenes.map((scene, i) => {
    const { cues, frames } = timeline.scenes[i]!;
    return { scene, animation: describeAnimation(deps.renderer, scene.visual, cues, { frames, ...run.output }) };
  });
}

/** One segment per scene, and the final video made from them. */
function composePlan(
  run: Run,
  timeline: Timeline,
  audioKeys: string[],
  clips: { asset: { relativePath: string } }[],
) {
  const { width, height } = run.output;
  const clipAt = (i: number) => ({ file: clips[i]!.asset.relativePath, frames: timeline.scenes[i]!.frames });
  const segments = run.script.scenes.map((scene, i) => {
    const spec: SegmentSpec = {
      fps: timeline.fps,
      transitionFrames: timeline.transitionFrames,
      transition: i === 0 ? "fade" : scene.transition,
      previous: i === 0 ? undefined : clipAt(i - 1),
      clip: clipAt(i),
      last: i === run.script.scenes.length - 1,
    };
    // Clip files are named by content hash, so the key changes whenever their picture does.
    const key = hash([SEGMENT_VERSION, width, height, spec]);
    return { sceneId: scene.id, key, spec, path: projectRelativePath(run.projectId, "renders", "segments", `${key}.mp4`) };
  });
  const music = run.script.music ? [run.script.music, production.music] : [];
  const key = hash([COMPOSE_VERSION, timeline, audioKeys, segments.map((s) => s.key), ...music]);
  const file = `${run.script.slug}-${key}`;
  return {
    key,
    segments,
    video: projectRelativePath(run.projectId, "renders", `${file}.mp4`),
    subtitles: projectRelativePath(run.projectId, "renders", `${file}.srt`),
  };
}

/** Everything composition needs, or undefined while narration or clips are missing. */
function composeInputs(deps: ProductionDeps, run: Run) {
  const audio = sceneAudio(deps, run);
  if (!audio) return undefined;
  const timeline = buildTimeline(audio, run.output.fps);
  const found = renderPlan(deps, run, timeline).map(({ scene, animation }) => {
    const reusable = findReusable(deps, animation.contentHash);
    return reusable && { scene, ...reusable };
  });
  if (!found.every((clip) => clip !== undefined)) return undefined;
  const clips = found;
  const plan = composePlan(run, timeline, audio.map((a) => a.key), clips);
  return { audio, timeline, clips, plan };
}

function findRender(deps: ProductionDeps, relativePath: string) {
  const render = deps.db.select().from(renders).where(eq(renders.relativePath, relativePath)).get();
  return render && existsSync(toAbsolute(deps.dataDir, relativePath)) ? render : undefined;
}

export function productionResult(deps: ProductionDeps, jobId: string) {
  const job = deps.queue.get(jobId);
  if (!job || job.status !== "succeeded") return undefined;
  const inputs = composeInputs(deps, runSchema.parse(job.payload));
  return inputs && findRender(deps, inputs.plan.video);
}

/** One scene of a production: what exists of it so far. */
export interface SceneProgress {
  id: string;
  narrated: boolean;
  narrationFile: string | null;
  /** Seconds the scene's clip lasts; known once every scene is narrated. */
  seconds: number | null;
  /** When the narration starts within the clip. */
  narrationOffset: number | null;
  /** Identifies the scene's animation; known once every scene is narrated. */
  hash: string | null;
  clipFile: string | null;
}

/** Where each scene of a script stands: its narration, length and finished animation. */
export function sceneProgress(deps: ProductionDeps, projectId: string, input: Script, output: OutputSettings): SceneProgress[] {
  const script = resolveMedia(deps.db, deps.dataDir, input);
  const run: Run = { projectId, script, output: outputSchema.parse(output) };
  const audio = sceneAudio(deps, run);
  const timeline = audio && buildTimeline(audio, run.output.fps);
  const plan = timeline && renderPlan(deps, run, timeline);
  return script.scenes.map((scene, i) => {
    const key = scene.narration.length ? narrationKey(deps, script.voice, scene.narration, scene.spoken) : "silent";
    const narrationFile = scene.narration.length ? narrationPath(projectId, scene.id, key) : null;
    const placed = timeline?.scenes[i];
    const hash = plan?.[i]?.animation.contentHash ?? null;
    return {
      id: scene.id,
      narrated: !narrationFile || Boolean(findAsset(deps, narrationFile)),
      narrationFile: narrationFile && findAsset(deps, narrationFile) ? narrationFile : null,
      seconds: placed ? placed.frames / run.output.fps : null,
      narrationOffset: placed ? (placed.narrationFrame - placed.startFrame) / run.output.fps : null,
      hash,
      clipFile: hash ? (findReusable(deps, hash)?.asset.relativePath ?? null) : null,
    };
  });
}

/** The queued, running or failed render of an animation, if one was asked for. */
export function renderJobOf(deps: ProductionDeps, projectId: string, hash: string) {
  return deps.db
    .select()
    .from(jobs)
    .where(eq(jobs.idempotencyKey, `${RENDER_JOB}:v2:${projectId}:${hash}`))
    .get();
}

/**
 * Queues the animations a script lacks, for the scenes named (or all), and nothing else: no
 * segment, no final video. A render that failed or was cancelled is tried again.
 */
export async function queueSceneRenders(
  deps: ProductionDeps,
  projectId: string,
  input: Script,
  output: OutputSettings,
  only?: Set<string>,
): Promise<{ id: string; hash: string; queued: boolean }[]> {
  const script = resolveMedia(deps.db, deps.dataDir, input);
  for (const scene of script.scenes) deps.renderer.fingerprint(scene.visual);
  const run: Run = { projectId, script, output: outputSchema.parse(output) };
  const audio = sceneAudio(deps, run);
  if (!audio) throw new Error("The video's narration is not complete yet, so scenes cannot be rendered");
  const timeline = buildTimeline(audio, run.output.fps);
  const wanted = renderPlan(deps, run, timeline).flatMap((c, i) =>
    !only || only.has(c.scene.id) ? [{ ...c, cues: timeline.scenes[i]!.cues }] : [],
  );
  const missing = wanted.filter((c) => !findReusable(deps, c.animation.contentHash));
  const { width, height } = run.output;
  await requireDiskSpace(
    deps.dataDir,
    estimateVideoBytes(missing.reduce((sum, c) => sum + c.animation.spec.frames, 0), width, height),
  );
  return wanted.map(({ scene, animation, cues }) => {
    const hash = animation.contentHash;
    if (!missing.some((m) => m.animation.contentHash === hash)) return { id: scene.id, hash, queued: false };
    const instance = findInstance(deps.db, hash);
    if (instance?.reviewStatus === "rejected") {
      throw new Error(`Scene "${scene.id}" needs animation ${instance.id}, which was rejected. Change the scene's visual.`);
    }
    const earlier = renderJobOf(deps, projectId, hash);
    if (earlier && (earlier.status === "failed" || earlier.status === "cancelled")) deps.queue.reopen(earlier.id);
    const { frames, fps } = animation.spec;
    ensureJob(deps, RENDER_JOB, `${projectId}:${hash}`, {
      projectId,
      sceneId: scene.id,
      description: `${script.title}: ${scene.title}`,
      tags: scene.tags,
      visual: scene.visual,
      sentenceStarts: cues,
      output: { frames, fps, width, height },
    });
    return { id: scene.id, hash, queued: true };
  });
}

/** What exists and what is still to do for a script at an output format. */
export function productionStatus(deps: ProductionDeps, input: Script, output: OutputSettings) {
  const script = resolveMedia(deps.db, deps.dataDir, input);
  const project = deps.db.select().from(projects).where(eq(projects.slug, script.slug)).get();
  if (!project) return undefined;
  const run: Run = { projectId: project.id, script, output: outputSchema.parse(output) };
  const total = script.scenes.length;
  const narrated = script.scenes.filter((scene) => {
    if (!scene.narration.length) return true;
    const key = narrationKey(deps, script.voice, scene.narration, scene.spoken);
    return findAsset(deps, narrationPath(project.id, scene.id, key));
  }).length;
  const audio = sceneAudio(deps, run);
  const plan = audio && renderPlan(deps, run, buildTimeline(audio, run.output.fps));
  const rendered = plan?.filter((c) => findReusable(deps, c.animation.contentHash)).length ?? 0;
  const inputs = composeInputs(deps, run);
  const segments = inputs?.plan.segments.filter((s) => findAsset(deps, s.path)).length ?? 0;
  // Each scene's own progress, for the list on the production page.
  const perScene = script.scenes.map((scene, i) => ({
    id: scene.id,
    title: scene.title,
    template: scene.visual.template,
    narrated: !scene.narration.length || Boolean(findAsset(deps, narrationPath(project.id, scene.id, narrationKey(deps, script.voice, scene.narration, scene.spoken)))),
    rendered: Boolean(plan?.[i] && findReusable(deps, plan[i]!.animation.contentHash)),
    assembled: Boolean(inputs?.plan.segments[i] && findAsset(deps, inputs.plan.segments[i]!.path)),
  }));
  const video = inputs && findRender(deps, inputs.plan.video)?.relativePath;
  const failed = deps.queue
    .list()
    .filter((j) => STEP_TYPES.includes(j.type) && j.status === "failed")
    .filter((j) => (j.payload as { projectId?: string }).projectId === project.id);
  return { projectId: project.id, total, narrated, rendered, segments, video, failed, perScene };
}

/** Creates or updates the project for a script and queues its production. */
export function startProduction(deps: ProductionDeps, input: Script, output: OutputSettings): Job {
  const settings = outputSchema.parse(output);
  // Credits and labels come from the media records, so a script cannot leave them out.
  const script = resolveMedia(deps.db, deps.dataDir, input);
  for (const scene of script.scenes) deps.renderer.fingerprint(scene.visual);

  const projectId = deps.db.transaction(
    () => {
      const existing = deps.db.select().from(projects).where(eq(projects.slug, script.slug)).get();
      const id = existing?.id ?? randomUUID();
      if (existing) {
        deps.db.update(projects).set({ title: script.title, topic: script.topic }).where(eq(projects.id, id)).run();
      } else {
        deps.db
          .insert(projects)
          .values({ id, slug: script.slug, title: script.title, topic: script.topic, createdAt: Date.now() })
          .run();
      }
      const keys = script.scenes.map((s) => s.id);
      deps.db.delete(scenes).where(and(eq(scenes.projectId, id), notInArray(scenes.key, keys))).run();
      script.scenes.forEach((scene, position) => {
        const values = {
          position,
          title: scene.title,
          visualType: scene.visual.template === "clip" ? "footage" : "html_animation",
          narration: scene.narration.join(" "),
          spec: scene,
        };
        deps.db
          .insert(scenes)
          .values({ id: randomUUID(), projectId: id, key: scene.id, ...values })
          .onConflictDoUpdate({ target: [scenes.projectId, scenes.key], set: values })
          .run();
      });
      return id;
    },
    { behavior: "immediate" },
  );
  createProjectFolders(deps.dataDir, projectId);
  removeStalePartials(
    [
      libraryRelativePath("animations"),
      projectRelativePath(projectId, "audio"),
      projectRelativePath(projectId, "renders"),
      projectRelativePath(projectId, "renders", "segments"),
    ].map((folder) => toAbsolute(deps.dataDir, folder)),
  );

  // Running a script again retries the steps that failed last time. Cancelled steps and earlier
  // runs of the production itself (another size, an older plan) stay as they are: reopening them
  // would render old plans again, ahead of the scenes that are wanted now. A cancelled step the
  // new run needs is reopened when the run asks for it (see ensureJob).
  for (const job of deps.queue.list()) {
    const owner = (job.payload as { projectId?: string }).projectId;
    if (JOB_TYPES.includes(job.type) && job.type !== PRODUCTION_JOB && owner === projectId && job.status === "failed") {
      deps.queue.reopen(job.id);
    }
  }

  const run: Run = { projectId, script, output: settings };
  const job = deps.queue.enqueue(PRODUCTION_JOB, run, { idempotencyKey: `production:${projectId}:${hash(run)}` });
  // This run itself: the same size and script, finished or stopped before, is taken up again.
  if (job.status === "succeeded" || job.status === "failed" || job.status === "cancelled") deps.queue.reopen(job.id);
  return deps.queue.get(job.id)!;
}

/** Queues a step whose output is missing; throws once that step has failed. */
function ensureJob(deps: ProductionDeps, type: string, key: string, payload: unknown): Job {
  // "v2": jobs queued by earlier versions carried a different payload.
  let job = deps.queue.enqueue(type, payload, { idempotencyKey: `${type}:v2:${key}` });
  // Cancelled earlier, needed now: the run asking for it is the reason to do it.
  if (job.status === "cancelled" && deps.queue.reopen(job.id)) job = deps.queue.get(job.id)!;
  if (job.status === "failed" || job.status === "cancelled") {
    throw new NonRetryableError(`${type} ${job.status}: ${job.lastError ?? "no details"}`);
  }
  // Succeeded earlier but the file is gone: produce it again.
  if (job.status === "succeeded") deps.queue.reopen(job.id);
  return job;
}

/**
 * Advances a production by queuing whatever is missing. All progress lives in files and the
 * database, so an interrupted run continues from the last finished step.
 */
function orchestrate(deps: ProductionDeps, pollMs: number): JobHandler {
  return async ({ job, cancelRequested }: JobContext): Promise<JobResult> => {
    const run = runSchema.parse(job.payload);
    const { projectId, script } = run;

    if (cancelRequested) {
      for (const other of deps.queue.list()) {
        if (other.id !== job.id && (other.payload as { projectId?: string }).projectId === projectId) {
          if (JOB_TYPES.includes(other.type)) deps.queue.cancel(other.id);
        }
      }
      return { status: "cancelled" };
    }
    const waiting: JobResult = { status: "wait", delayMs: pollMs };
    // Working out what is missing means reading every input, so only do it between stages.
    if (deps.queue.pending(STEP_TYPES, projectId) > 0) return waiting;
    const { width, height } = run.output;

    const audio = sceneAudio(deps, run);
    if (!audio) {
      await requireDiskSpace(deps.dataDir);
      for (const scene of script.scenes) {
        if (!scene.narration.length) continue;
        const key = narrationKey(deps, script.voice, scene.narration, scene.spoken);
        if (findAsset(deps, narrationPath(projectId, scene.id, key))) continue;
        ensureJob(deps, NARRATION_JOB, `${projectId}:${scene.id}:${key}`, {
          projectId,
          sceneId: scene.id,
          voice: script.voice,
          narration: scene.narration,
          spoken: scene.spoken,
        });
      }
      return waiting;
    }

    const timeline = buildTimeline(audio, run.output.fps);
    const missing = renderPlan(deps, run, timeline).filter((c) => !findReusable(deps, c.animation.contentHash));
    if (missing.length > 0) {
      await writeFile(
        toAbsolute(deps.dataDir, projectRelativePath(projectId, "manifests", "timeline.json")),
        JSON.stringify(timeline, null, 2),
      );
      // Clips, then segments and the final video of the same total length.
      const frames = missing.reduce((sum, c) => sum + c.animation.spec.frames, 0) + 2 * timeline.totalFrames;
      await requireDiskSpace(deps.dataDir, estimateVideoBytes(frames, width, height));
      for (const { scene, animation } of missing) {
        const instance = findInstance(deps.db, animation.contentHash);
        if (instance?.reviewStatus === "rejected") {
          throw new NonRetryableError(
            `Scene "${scene.id}" needs animation ${instance.id}, which was rejected. ` +
              "Change the scene's visual, or review the animation again.",
          );
        }
        const { frames, fps } = animation.spec;
        // Keyed by content, so scenes that look identical are rendered once.
        ensureJob(deps, RENDER_JOB, `${projectId}:${animation.contentHash}`, {
          projectId,
          sceneId: scene.id,
          description: `${script.title}: ${scene.title}`,
          tags: scene.tags,
          visual: scene.visual,
          sentenceStarts: timeline.scenes.find((s) => s.id === scene.id)!.cues,
          output: { frames, fps, width, height },
        });
      }
      await logLine(deps, projectId, `${missing.length} of ${script.scenes.length} animations to render`);
      return waiting;
    }

    const inputs = composeInputs(deps, run)!;
    if (findRender(deps, inputs.plan.video)) {
      if (production.shorts.count > 0 && !(await readShorts(deps.dataDir, projectId, inputs.plan.key))) {
        const shorts = deps.queue.enqueue(
          SHORTS_JOB,
          { projectId, videoKey: inputs.plan.key, video: inputs.plan.video, run },
          { idempotencyKey: `${SHORTS_JOB}:v${SHORTS_VERSION}:${projectId}:${inputs.plan.key}` },
        );
        // The video is finished either way; a failed Short is reported, not a failed production.
        if (shorts.status === "failed" || shorts.status === "cancelled") {
          await logLine(deps, projectId, `shorts ${shorts.status}: ${shorts.lastError ?? "no details"}`);
        } else {
          if (shorts.status === "succeeded") deps.queue.reopen(shorts.id);
          return waiting;
        }
      }
      await logLine(deps, projectId, `production complete: ${inputs.plan.video}`);
      return { status: "done" };
    }
    const segments = inputs.plan.segments.filter((s) => !findAsset(deps, s.path));
    if (segments.length > 0) {
      await requireDiskSpace(deps.dataDir, estimateVideoBytes(2 * timeline.totalFrames, width, height));
      for (const { sceneId, key, spec } of segments) {
        ensureJob(deps, SEGMENT_JOB, `${projectId}:${key}`, { projectId, sceneId, key, size: { width, height }, spec });
      }
      await logLine(deps, projectId, `${segments.length} of ${inputs.plan.segments.length} segments to encode`);
      return waiting;
    }
    ensureJob(deps, COMPOSE_JOB, `${projectId}:${inputs.plan.key}`, run);
    return waiting;
  };
}

async function saveAsset(
  deps: ProductionDeps,
  values: Omit<typeof assets.$inferInsert, "id" | "sizeBytes" | "createdAt">,
): Promise<void> {
  const { size } = await stat(toAbsolute(deps.dataDir, values.relativePath));
  const row = { ...values, sizeBytes: size, createdAt: Date.now() };
  deps.db
    .insert(assets)
    .values({ id: randomUUID(), ...row })
    .onConflictDoUpdate({ target: assets.relativePath, set: row })
    .run();
}

/** Writes through a temporary name, so a file at its final path is always complete. */
async function writeAtomically<T>(destination: string, write: (partial: string) => Promise<T>): Promise<T> {
  await mkdir(path.dirname(destination), { recursive: true });
  const partial = `${destination}.part`;
  try {
    const result = await write(partial);
    await rename(partial, destination);
    return result;
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
}

/**
 * Records a scene's narration unless it exists already, and says how long it measured. Scene
 * planning uses this to know a scene's length before choosing footage for it.
 */
export async function ensureNarration(
  deps: ProductionDeps,
  projectId: string,
  sceneId: string,
  voice: Script["voice"],
  narration: string[],
  signal?: AbortSignal,
  spoken?: string[],
): Promise<{ audioSeconds: number; sentences: SentenceTiming[] }> {
  const key = narrationKey(deps, voice, narration, spoken);
  const relativePath = narrationPath(projectId, sceneId, key);
  // A worker can die after finishing the file but before reporting the job done.
  const existing = findAsset(deps, relativePath);
  if (existing) return narrationMetadata.parse(existing.metadata);
  const started = Date.now();
  let sentences: SentenceTiming[] = [];
  let audioSeconds = 0;
  await requireDiskSpace(deps.dataDir);
  const same = deps.db
    .select()
    .from(assets)
    .where(and(eq(assets.projectId, projectId), eq(assets.kind, "audio"), eq(assets.cacheKey, key)))
    .all()
    .find((asset) => findAsset(deps, asset.relativePath));
  if (same) {
    // Planning a retold script renumbers its scenes; a paid voice must not be charged again.
    await writeAtomically(toAbsolute(deps.dataDir, relativePath), (partial) =>
      copyFile(toAbsolute(deps.dataDir, same.relativePath), partial),
    );
    await saveAsset(deps, { projectId, kind: "audio", relativePath, mimeType: "audio/wav", sceneKey: sceneId, cacheKey: key, metadata: same.metadata });
    return narrationMetadata.parse(same.metadata);
  }
  await writeAtomically(toAbsolute(deps.dataDir, relativePath), async (partial) => {
    sentences = await narrate(deps.tts, narration, voice, partial, signal, spoken, projectId);
    audioSeconds = Number((await probe(partial)).format.duration);
  });
  const generationMs = Date.now() - started;
  await saveAsset(deps, {
    projectId,
    kind: "audio",
    relativePath,
    mimeType: "audio/wav",
    sceneKey: sceneId,
    cacheKey: key,
    metadata: { audioSeconds, sentences, generationMs, engine: deps.tts.id, voice },
  });
  await logLine(deps, projectId, `narrated ${sceneId}: ${audioSeconds.toFixed(2)}s of audio in ${generationMs}ms`);
  return { audioSeconds, sentences };
}

/** Keeps only the segments of the latest video, so editing a script does not pile them up. */
async function removeSupersededSegments(deps: ProductionDeps, projectId: string, current: Set<string>) {
  const folder = projectRelativePath(projectId, "renders", "segments");
  for (const name of await readdir(toAbsolute(deps.dataDir, folder))) {
    const relativePath = `${folder}/${name}`;
    if (!name.endsWith(".mp4") || current.has(relativePath)) continue;
    await rm(toAbsolute(deps.dataDir, relativePath), { force: true });
    deps.db.delete(assets).where(eq(assets.relativePath, relativePath)).run();
  }
}

/**
 * Handlers for the extra workers of a parallel run. All but the first wait while memory is
 * short, so there is always one that makes progress.
 */
export function parallelHandlers(handlers: Record<string, JobHandler>, index: number): Record<string, JobHandler> {
  return Object.fromEntries(
    PARALLEL_TYPES.map((type): [string, JobHandler] => [
      type,
      async (context) =>
        index > 0 && !context.cancelRequested && !hasMemoryForAnotherStep()
          ? { status: "wait", delayMs: 5_000 }
          : handlers[type]!(context),
    ]),
  );
}

/** The hashtags of the video's publishing ideas, once written. */
function ideaHashtags(deps: ProductionDeps, projectId: string): string[] {
  const file = toAbsolute(deps.dataDir, projectRelativePath(projectId, "reports", "publishing-ideas.json"));
  if (!existsSync(file)) return [];
  try {
    const { hashtags } = JSON.parse(readFileSync(file, "utf8")) as { hashtags?: unknown };
    return Array.isArray(hashtags) ? hashtags.filter((h): h is string => typeof h === "string") : [];
  } catch {
    return [];
  }
}

async function shortsOf(
  deps: ProductionDeps,
  { projectId, videoKey, video, run }: { projectId: string; videoKey: string; video: string; run: Run },
  signal?: AbortSignal,
  plan?: OwnerShort[],
  settings: ShortSettings = production.shorts,
): Promise<MadeShort[]> {
  const audio = sceneAudio(deps, run);
  if (!audio) throw new NonRetryableError("The narration of this video is missing, so its Shorts cannot be timed");
  const timeline = buildTimeline(audio, run.output.fps);
  await requireDiskSpace(deps.dataDir);
  const started = Date.now();
  const made = await makeShorts(
    deps.dataDir,
    {
      projectId,
      videoKey,
      video,
      script: run.script,
      timeline,
      audio,
      narration: audio.map((a) => a.path),
      hashtags: ideaHashtags(deps, projectId),
    },
    settings,
    { signal, plan, log: (message) => void logLine(deps, projectId, message) },
  );
  await logLine(deps, projectId, `${made.length} shorts in ${Date.now() - started}ms`);
  return made;
}

/**
 * Makes the Shorts of a project's latest finished video (or the one named), for videos made
 * before Shorts were a step. Uses the production run that made it, found by its timeline and
 * narration, so nothing is rendered again.
 */
export async function shortsForRender(
  deps: ProductionDeps,
  projectId: string,
  options: { video?: string; signal?: AbortSignal; plan?: OwnerShort[]; settings?: ShortSettings } = {},
): Promise<{ video: string; shorts: MadeShort[] }> {
  const all = deps.db.select().from(renders).where(eq(renders.projectId, projectId)).all();
  const render = options.video
    ? all.find((r) => r.relativePath === options.video || r.relativePath.endsWith(`/${options.video}`))
    : all.sort((a, b) => b.createdAt - a.createdAt).find((r) => existsSync(toAbsolute(deps.dataDir, r.relativePath)));
  if (!render) throw new Error("This project has no finished video");
  const made = render.config as { timeline: Timeline; narration: string[] };
  const runs = deps.queue
    .list()
    .filter((j) => j.type === PRODUCTION_JOB && (j.payload as { projectId?: string }).projectId === projectId)
    .sort((a, b) => b.createdAt - a.createdAt)
    .flatMap((j) => {
      const parsed = runSchema.safeParse(j.payload);
      return parsed.success ? [parsed.data] : [];
    });
  const run = runs.find((candidate) => {
    const audio = sceneAudio(deps, candidate);
    return (
      audio &&
      JSON.stringify(audio.map((a) => a.path)) === JSON.stringify(made.narration) &&
      JSON.stringify(buildTimeline(audio, candidate.output.fps)) === JSON.stringify(made.timeline)
    );
  });
  if (!run) throw new Error("The script that made this video was not found, so its sentences cannot be timed");
  const shorts = await shortsOf(deps, { projectId, videoKey: render.cacheKey, video: render.relativePath, run }, options.signal, options.plan, options.settings);
  return { video: render.relativePath, shorts };
}

export function productionHandlers(deps: ProductionDeps, options: { pollMs?: number } = {}): Record<string, JobHandler> {
  return {
    [PRODUCTION_JOB]: orchestrate(deps, options.pollMs ?? 250),

    [NARRATION_JOB]: async ({ job, signal, cancelRequested }) => {
      if (cancelRequested) return { status: "cancelled" };
      const { projectId, sceneId, voice, narration, spoken } = narrationJobSchema.parse(job.payload);
      await ensureNarration(deps, projectId, sceneId, voice, narration, signal, spoken);
      return { status: "done" };
    },

    [RENDER_JOB]: async ({ job, signal, cancelRequested }) => {
      if (cancelRequested) return { status: "cancelled" };
      const step = renderJobSchema.parse(job.payload);
      const animation = describeAnimation(deps.renderer, step.visual, step.sentenceStarts, step.output);
      await requireDiskSpace(
        deps.dataDir,
        estimateVideoBytes(step.output.frames, step.output.width, step.output.height),
      );
      const started = Date.now();
      const { instance, reused } = await trackRender(`${step.projectId}/${step.sceneId}`, () =>
        obtainAnimation(deps, animation, { description: step.description, tags: step.tags }, signal),
      );
      const left = deps.queue.pending([RENDER_JOB], step.projectId) - 1;
      await logLine(
        deps,
        step.projectId,
        (reused
          ? `reused ${step.sceneId}: animation ${instance.id}`
          : `rendered ${step.sceneId}: ${step.output.frames} frames in ${Date.now() - started}ms`) + ` (${left} left)`,
      );
      return { status: "done" };
    },

    [SEGMENT_JOB]: async ({ job, signal, cancelRequested }) => {
      if (cancelRequested) return { status: "cancelled" };
      const { projectId, sceneId, key, size, spec } = segmentJobSchema.parse(job.payload);
      const relativePath = projectRelativePath(projectId, "renders", "segments", `${key}.mp4`);
      if (findAsset(deps, relativePath)) return { status: "done" };
      const absolute = (clip: { file: string; frames: number }) => ({ ...clip, file: toAbsolute(deps.dataDir, clip.file) });
      const started = Date.now();
      await requireDiskSpace(deps.dataDir, estimateVideoBytes(segmentFrames(spec), size.width, size.height));
      await writeAtomically(toAbsolute(deps.dataDir, relativePath), (partial) =>
        renderSegment(
          { ...spec, clip: absolute(spec.clip), previous: spec.previous && absolute(spec.previous) },
          partial,
          signal,
        ),
      );
      await saveAsset(deps, {
        projectId,
        kind: "video",
        relativePath,
        mimeType: "video/mp4",
        sceneKey: sceneId,
        cacheKey: key,
        metadata: { frames: segmentFrames(spec), ...size, fps: spec.fps },
      });
      await logLine(deps, projectId, `segment ${sceneId}: ${segmentFrames(spec)} frames in ${Date.now() - started}ms`);
      return { status: "done" };
    },

    [SHORTS_JOB]: async ({ job, signal, cancelRequested }) => {
      if (cancelRequested) return { status: "cancelled" };
      const { projectId, videoKey, video, run } = shortsJobSchema.parse(job.payload);
      await shortsOf(deps, { projectId, videoKey, video, run }, signal);
      return { status: "done" };
    },

    [COMPOSE_JOB]: async ({ job, signal, cancelRequested }) => {
      if (cancelRequested) return { status: "cancelled" };
      const run = runSchema.parse(job.payload);
      const inputs = composeInputs(deps, run);
      if (!inputs) throw new Error("Narration or scene clips are missing");
      const { audio, timeline, clips, plan } = inputs;
      if (findRender(deps, plan.video)) return { status: "done" };
      if (plan.segments.some((s) => !findAsset(deps, s.path))) throw new Error("Video segments are missing");
      const absolute = (relative: string) => toAbsolute(deps.dataDir, relative);
      const started = Date.now();
      const seconds = timeline.totalFrames / timeline.fps;
      await requireDiskSpace(deps.dataDir, estimateVideoBytes(timeline.totalFrames, run.output.width, run.output.height));

      await writeFile(absolute(plan.subtitles), toSrt(timeline, audio));
      const video = absolute(plan.video);
      // Temporary inputs of the final pass, named so that a killed run's leftovers get swept up.
      const narration = `${video}.narration.part`;
      const list = `${video}.segments.part`;
      let duration = 0;
      const { music } = run.script;
      const bed: Music | undefined = music && { file: absolute(`library/${music.source}`), levelDb: production.music.levelDb };
      try {
        await writeNarrationTrack(timeline, audio.map((a) => a.path && absolute(a.path)), narration);
        await writeSegmentList(
          list,
          plan.segments.map((s) => ({ file: absolute(s.path), frames: segmentFrames(s.spec) })),
          timeline.fps,
        );
        await writeAtomically(video, async (partial) => {
          await mux(timeline, list, narration, partial, signal, bed);
          const info = await probe(partial);
          duration = Number(info.format.duration);
          const frames = await countFrames(partial);
          const sound = info.streams.some((s) => s.codec_type === "audio");
          if (!sound || frames !== timeline.totalFrames || Math.abs(duration - seconds) > 0.2) {
            throw new Error(
              `Composed video failed verification: ${frames} frames and ${duration}s, ` +
                `expected ${timeline.totalFrames} frames and ${seconds}s with sound`,
            );
          }
        });
      } finally {
        await rm(narration, { force: true });
        await rm(list, { force: true });
      }

      let measured: Measured = {};
      try {
        measured = await measureSound(video, signal);
      } catch (error) {
        // The video is complete; the report says the level is unknown.
        if (signal.aborted) throw error;
      }
      try {
        // Looks at a frame of every footage scene of the finished video, for repeats.
        measured.lookalikes = await findLookalikes(video, timeline, run.script, signal);
      } catch (error) {
        if (signal.aborted) throw error;
      }
      const quality = reviewProduction(run.script, audio, run.output, measured, footageDescriptions(deps.db, run.script));
      await writeFile(absolute(plan.video.replace(/\.mp4$/, ".txt")), describeVideo(run.script, timeline));

      const report = {
        quality,
        script: run.script.slug,
        output: plan.video,
        subtitles: plan.subtitles,
        durationSeconds: duration,
        ...run.output,
        composeMs: Date.now() - started,
        tts: deps.tts.id,
        timeline,
        animations: clips.map((c) => ({ scene: c.scene.id, animationId: c.instance.id })),
        sources: run.script.sources,
        unverified: run.script.unverified,
        platform: `${process.platform}-${process.arch} node ${process.version}`,
      };
      await writeFile(
        absolute(projectRelativePath(run.projectId, "reports", `render-${plan.key}.json`)),
        JSON.stringify(report, null, 2),
      );
      const row = {
        projectId: run.projectId,
        cacheKey: plan.key,
        relativePath: plan.video,
        durationSeconds: duration,
        ...run.output,
        config: {
          timeline,
          animations: clips.map((c) => c.instance.id),
          clips: clips.map((c) => c.asset.relativePath),
          narration: audio.map((a) => a.path),
          quality,
        },
        createdAt: Date.now(),
      };
      deps.db
        .insert(renders)
        .values({ id: randomUUID(), ...row })
        .onConflictDoUpdate({ target: renders.relativePath, set: row })
        .run();
      for (const clip of clips) recordUsage(deps.db, clip.instance.id, run.projectId, clip.scene.id);
      await removeSupersededSegments(deps, run.projectId, new Set(plan.segments.map((s) => s.path)));
      await logLine(deps, run.projectId, `composed ${duration.toFixed(2)}s video in ${report.composeMs}ms`);
      return { status: "done" };
    },
  };
}
