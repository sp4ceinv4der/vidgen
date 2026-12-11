// Generated clips for scenes without good footage. Nothing is sent until the owner names the
// provider and confirms the cost; a finished clip is used only once they approve it.
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { desc, eq } from "drizzle-orm";
import { projectRelativePath, toAbsolute } from "../paths.ts";
import type { LlmImage } from "../providers/llm/types.ts";
import { assets, generations, media, plannedScenes, projects } from "../db/schema.ts";
import { production } from "../production/config.ts";
import { videoRequestSchema, type VideoRequest } from "../providers/types.ts";
import { versionsOf } from "../scriptwriting/editing.ts";
import { SYSTEM } from "../scriptwriting/prompts.ts";
import { callModel, selectModel as selectLlm } from "../services/llm.ts";
import { selectModel } from "../providers/select.ts";
import { requestVideo, reviewClip, VIDEO_SEND_JOB } from "../services/generation.ts";
import type { ClipEstimate } from "../server/contract.ts";
import { sameShot, takenShots } from "./shots.ts";
import { changeScene, clipVisual, findScene, latestPlan, LONGEST_GENERATED_SECONDS, longEnough, measure, type PlanningDeps } from "./engine.ts";
import type { Voice } from "./delivery.ts";
import { clipPromptPrompt, clipPromptSchema, type SceneData } from "./model.ts";
import { textCard } from "./visuals.ts";

export const clipRequest = (prompt: string, seconds: number, sourceImage?: string): VideoRequest => ({
  ...(sourceImage && { sourceImage }),
  prompt: `${prompt.replace(/[.\s]+$/, "")}. ${production.clipStyle} No text, captions, logos or watermarks.`,
  durationSeconds: Math.max(1, Math.min(15, Math.ceil(seconds))),
  resolution: "720p",
  aspectRatio: "16:9",
});

export type ClipStatus = "sending" | "stalled" | "ready" | "approved" | "failed" | "needs_review";

function jobOf(deps: PlanningDeps, generationId: string) {
  return deps.generation.queue
    .list()
    .find((j) => (j.payload as { generationId?: string }).generationId === generationId);
}

export function clipState(deps: PlanningDeps, generationId: string) {
  const { db } = deps.llm;
  const generation = db.select().from(generations).where(eq(generations.id, generationId)).get();
  if (!generation) return undefined;
  const file = db.select().from(assets).where(eq(assets.generationId, generationId)).get()?.relativePath;
  const job = jobOf(deps, generationId);
  const stopped = job?.status === "failed" || job?.status === "cancelled";
  let status: ClipStatus = "sending";
  if (generation.status === "succeeded") status = generation.reviewStatus === "approved" ? "approved" : "ready";
  else if (generation.status === "needs_review") status = "needs_review";
  else if (generation.status === "failed" || generation.status === "cancelled") status = "failed";
  // Refused before sending (such as by a spending limit): nothing was started.
  else if (stopped && generation.status === "planned") status = "failed";
  // Sent, but we stopped asking: it may well exist and be paid for, so it is not sent again.
  else if (stopped) status = "stalled";
  return { generation, file, status, error: generation.error ?? (stopped ? job!.lastError : null) };
}

/** Asks the provider again about a clip already sent. Nothing new is requested. */
export function askAgain(deps: PlanningDeps, projectId: string, key: string): void {
  const { scene } = findScene(deps, projectId, key);
  const id = scene.data.ai?.generationId;
  if (!id || clipState(deps, id)?.status !== "stalled") throw new Error("There is nothing to ask about");
  deps.generation.queue.retry(jobOf(deps, id)!.id);
}

/** A clip that is on its way or unreviewed has to be settled before another is asked for. */
function requireSettled(deps: PlanningDeps, data: SceneData): void {
  const status = data.ai?.generationId && clipState(deps, data.ai.generationId)?.status;
  if (status === "ready") throw new Error("Accept or reject the finished clip first");
  if (status && status !== "approved" && status !== "failed") throw new Error("This clip is already on its way");
}

/**
 * Writes the prompt for a clip to take the place of what a scene shows now. Nothing is sent: the
 * scene keeps its picture until the owner confirms the cost and then accepts the clip.
 */
const EXTENSIONS = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" } as const;
export interface ClipWishes {
  /** What the prompt should do, in the owner's words. */
  instructions?: string;
  /** An example picture: the video starts from it. "remove" drops the one already given. */
  image?: LlmImage | "remove";
}

export async function replaceWithClip(deps: PlanningDeps, projectId: string, key: string, wishes: ClipWishes = {}): Promise<void> {
  const { plan, scene } = findScene(deps, projectId, key);
  const { data } = scene;
  requireSettled(deps, data);
  const seconds =
    data.seconds ?? (await measure(deps, projectId, key, data.sentences, plan.voice as Voice, undefined, data.spoken));
  if (seconds > LONGEST_GENERATED_SECONDS) {
    throw new Error(`This scene lasts ${seconds.toFixed(1)}s; a generated clip fills at most ${LONGEST_GENERATED_SECONDS}s`);
  }
  const instructions = wishes.instructions?.trim().slice(0, 1_500) || undefined;
  // The example picture is kept inside the project, so the video request can point at it.
  let image = wishes.image === "remove" ? undefined : data.ai?.image;
  let shown: LlmImage[] | undefined;
  if (wishes.image && wishes.image !== "remove") {
    const bytes = Buffer.from(wishes.image.data, "base64");
    if (bytes.length === 0 || bytes.length > 8 * 1024 * 1024) throw new Error("The example picture must be under 8 MB.");
    image = projectRelativePath(projectId, "assets", `example-${randomUUID()}${EXTENSIONS[wishes.image.mediaType]}`);
    mkdirSync(path.dirname(toAbsolute(deps.production.dataDir, image)), { recursive: true });
    await writeFile(toAbsolute(deps.production.dataDir, image), bytes);
    shown = [wishes.image];
  }
  const seen = Boolean(shown) && selectLlm(deps.llm).provider.supportsImages === true;
  const answer = await callModel(deps.llm, {
    purpose: `clip-prompt:${plan.id}:${key}`,
    ...(seen && { images: shown }),
    projectId,
    system: SYSTEM,
    prompt: clipPromptPrompt({
      documentary: versionsOf(deps.llm.db, projectId).find((v) => v.id === plan.versionId)!.title,
      chapter: data.chapter,
      title: data.title,
      narration: data.sentences.join(" "),
      shows: data.footage?.shows ?? "",
      seconds,
      previous: data.ai?.prompt ?? "",
      instructions,
      firstFrame: Boolean(image),
      seen,
      shots: takenShots(
        deps.llm.db,
        projectId,
        plan.scenes.flatMap((s) => (s.key !== key && s.data.ai ? [s.data.ai.prompt] : [])),
      ),
    }),
    schema: clipPromptSchema,
    maxOutputTokens: 8_000,
  });
  const prompt = answer.data.prompt.trim().slice(0, 2_000);
  if (!prompt) throw new Error("No prompt was written. Try again.");
  // The scene may have changed while the model was writing.
  const latest = findScene(deps, projectId, key).scene;
  requireSettled(deps, latest.data);
  changeScene(deps, latest.id, { ...latest.data, seconds, ai: { prompt, replace: true, ...(image && { image }) }, note: undefined });
}

/** Scenes with a suggestion that has not been sent, or whose request came to nothing. */
function waiting(deps: PlanningDeps, projectId: string) {
  const plan = latestPlan(deps, projectId);
  if (!plan) throw new Error("Plan the scenes first");
  return plan.scenes.filter((s) => {
    if (!s.data.ai || (s.data.source !== "animation" && !s.data.ai.replace)) return false;
    const status = s.data.ai.generationId && clipState(deps, s.data.ai.generationId)?.status;
    return !status || status === "failed";
  });
}

/** What sending the suggestions to a provider would cost. */
export async function estimateClips(deps: PlanningDeps, projectId: string, provider: string) {
  const { registry, prices } = deps.generation;
  const clips: ClipEstimate["clips"] = [];
  const sent = deps.llm.db
    .select()
    .from(generations)
    .where(eq(generations.projectId, projectId))
    .all()
    .filter((g) => g.status === "succeeded")
    .map((g) => videoRequestSchema.parse(g.request).prompt);
  for (const scene of waiting(deps, projectId)) {
    const wanted = clipRequest(scene.data.ai!.prompt, scene.data.seconds ?? 8, scene.data.ai!.image);
    const { model, estimate } = await selectModel(registry, prices, wanted, { provider });
    const { prompt } = scene.data.ai!;
    // Paid for before, here or earlier in this very batch.
    const repeat = [...sent, ...clips.map((c) => c.prompt)].some((other) => sameShot(other, prompt));
    clips.push({ key: scene.key, title: scene.data.title, prompt, seconds: wanted.durationSeconds, model, micros: estimate.micros, repeat });
  }
  return { clips, totalMicros: clips.reduce((sum, c) => sum + c.micros, 0) };
}

export async function sendClips(deps: PlanningDeps, projectId: string, provider: string, keys: string[]): Promise<number> {
  const chosen = waiting(deps, projectId).filter((s) => keys.includes(s.key));
  for (const scene of chosen) {
    const { generation } = await requestVideo(
      deps.generation,
      projectId,
      clipRequest(scene.data.ai!.prompt, scene.data.seconds ?? 8, scene.data.ai!.image),
      { provider },
      VIDEO_SEND_JOB,
    );
    changeScene(deps, scene.id, { ...scene.data, ai: { ...scene.data.ai!, generationId: generation.id } });
  }
  return chosen.length;
}

export function setClipPrompt(deps: PlanningDeps, projectId: string, key: string, prompt: string): void {
  const { scene } = findScene(deps, projectId, key);
  const status = scene.data.ai?.generationId && clipState(deps, scene.data.ai.generationId)?.status;
  if (status && status !== "failed" && status !== "ready") throw new Error("This clip is already on its way");
  const ai = prompt.trim() ? { prompt: prompt.trim(), replace: scene.data.ai?.replace, ...(scene.data.ai?.image && { image: scene.data.ai.image }) } : undefined;
  changeScene(deps, scene.id, { ...scene.data, ai });
}

export async function reviewSceneClip(deps: PlanningDeps, projectId: string, key: string, verdict: "approved" | "rejected"): Promise<void> {
  const { scene } = findScene(deps, projectId, key);
  const id = scene.data.ai?.generationId;
  if (!id) throw new Error("This scene has no generated clip");
  const shown = shownGeneration(deps, scene.data);
  const { prompt } = scene.data.ai!;
  if (verdict === "approved") {
    const replaced = shown === id ? undefined : shown;
    // A clip also used elsewhere only did not suit this scene; it stays approved for others.
    const keep = usedElsewhere(deps, scene.id, scene.data);
    const item = await reviewClip(deps.generation, id, verdict, undefined, replaced);
    changeScene(deps, scene.id, {
      ...scene.data,
      visual: clipVisual(item!),
      source: "ai",
      ai: { prompt, generationId: id },
      note: undefined,
    });
    if (replaced && !keep) await reviewClip(deps.generation, replaced, "rejected", "Replaced by the owner");
    return;
  }
  await reviewClip(deps.generation, id, verdict);
  // Rejecting the clip on screen leaves a text card; rejecting a would-be replacement changes nothing.
  const onScreen = shown === id;
  const source = onScreen ? "animation" : scene.data.source;
  changeScene(deps, scene.id, {
    ...scene.data,
    visual: onScreen ? textCard(scene.data.chapter, scene.data.title) : scene.data.visual,
    source,
    ai: { prompt, replace: source !== "animation" || undefined },
    note: "The generated clip was rejected. Change the prompt and send it again, or choose something else.",
  });
}

/**
 * Every finished clip from any documentary, for the owner to use again at no cost. Rejected ones
 * are listed too: the owner may change their mind, though planning never places one by itself. `scene` is the number of the scene in this documentary's plan that already shows it.
 */
export function ownClips(deps: PlanningDeps, projectId: string) {
  const { db } = deps.llm;
  const onScreen = new Map<string, number>();
  latestPlan(deps, projectId)?.scenes.forEach(({ data }, i) => {
    const id = shownGeneration(deps, data);
    if (id) onScreen.set(id, i + 1);
  });
  return db
    .select({ generation: generations, file: assets.relativePath, documentary: projects.title })
    .from(generations)
    .innerJoin(assets, eq(assets.generationId, generations.id))
    .innerJoin(projects, eq(projects.id, generations.projectId))
    .orderBy(desc(generations.createdAt))
    .all()
    .filter(({ generation: g }) => g.status === "succeeded" && !g.simulated)
    .map(({ generation: g, file, documentary }) => {
      const { prompt, durationSeconds } = videoRequestSchema.parse(g.request);
      return {
        generationId: g.id,
        prompt,
        seconds: durationSeconds,
        file,
        documentary,
        accepted: g.reviewStatus === "approved",
        rejected: g.reviewStatus === "rejected",
        scene: onScreen.get(g.id) ?? null,
      };
    });
}

/** Puts a clip made earlier into a scene. Nothing is sent; one not accepted now is accepted. */
export async function useOwnClip(deps: PlanningDeps, projectId: string, key: string, generationId: string): Promise<void> {
  const { plan, scene } = findScene(deps, projectId, key);
  const { data } = scene;
  const pending = data.ai?.generationId && clipState(deps, data.ai.generationId)?.status;
  if (pending === "sending" || pending === "stalled" || pending === "needs_review") {
    throw new Error("This clip is already on its way");
  }
  const clip = ownClips(deps, projectId).find((c) => c.generationId === generationId);
  if (!clip) throw new Error("This clip cannot be used");
  const seconds =
    data.seconds ?? (await measure(deps, projectId, key, data.sentences, plan.voice as Voice, undefined, data.spoken));
  if (!longEnough(clip.seconds, seconds)) {
    throw new Error(`The footage is ${clip.seconds.toFixed(1)}s, too short for a ${seconds.toFixed(1)}s scene`);
  }
  const item = clip.accepted
    ? deps.llm.db.select().from(media).where(eq(media.generationId, generationId)).get()
    : await reviewClip(deps.generation, generationId, "approved");
  if (!item) throw new Error("This clip cannot be used");
  changeScene(deps, scene.id, {
    ...data,
    seconds,
    searched: true,
    visual: clipVisual(item),
    source: "ai",
    ai: { prompt: clip.prompt, generationId },
    note: undefined,
  });
}

/** Whether what this scene shows is also on screen in an earlier plan or another documentary. */
function usedElsewhere(deps: PlanningDeps, sceneId: string, data: SceneData): boolean {
  const { visual } = data;
  if (visual.template !== "clip") return false;
  return deps.llm.db
    .select()
    .from(plannedScenes)
    .all()
    .some((row) => {
      const other = (row.data as SceneData).visual;
      return row.id !== sceneId && other.template === "clip" && other.source === visual.source;
    });
}

/** The generation whose clip the scene shows now, if it shows one. */
function shownGeneration(deps: PlanningDeps, data: SceneData): string | undefined {
  if (data.source !== "ai" || data.visual.template !== "clip") return undefined;
  const item = deps.llm.db.select().from(media).where(eq(media.relativePath, `library/${data.visual.source}`)).get();
  return item?.generationId ?? undefined;
}
