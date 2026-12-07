// From an approved script to scenes ready for production, as a job that saves after every step:
// each chapter is divided into scenes, then each footage scene is narrated (to know how long it
// lasts), searched for in the libraries, and judged. Where nothing is good enough, a generated
// clip is only suggested; sending it is the owner's decision (see clips.ts).
import { randomUUID } from "node:crypto";
import { asc, desc, eq } from "drizzle-orm";
import { plannedScenes, projects, scenePlans } from "../db/schema.ts";
import { NonRetryableError, type JobHandler, type JobResult } from "../jobs/worker.ts";
import { fetchPreview, importStock } from "../media/stock.ts";
import { mediaReference, type Media } from "../media/library.ts";
import { createProjectFolders } from "../paths.ts";
import { production } from "../production/config.ts";
import { getVideoSettings } from "../pricing/budget.ts";
import { ensureNarration, type ProductionDeps } from "../production/pipeline.ts";
import { buildTimeline } from "../production/timeline.ts";
import type { StockItem, StockKind, StockProvider } from "../providers/stock/types.ts";
import { cuesIn, visualSchema, type Visual } from "../render/templates.ts";
import { chaptersOf } from "../scriptwriting/factcheck.ts";
import { versionsOf } from "../scriptwriting/editing.ts";
import type { Fact } from "../scriptwriting/model.ts";
import { SYSTEM } from "../scriptwriting/prompts.ts";
import { splitSentences } from "../scriptwriting/sentences.ts";
import { callStep, estimateCall, selectModel, type LlmDeps } from "../services/llm.ts";
import type { GenerationDeps } from "../services/generation.ts";
import {
  GOOD_SCORE,
  judgePrompt,
  judgeSchema,
  planPrompt,
  planSchema,
  type Candidate,
  type FootageWish,
  type Plan,
  type SceneData,
} from "./model.ts";
import { directDelivery, type Voice } from "./delivery.ts";
import { checkVisual, clip, textCard } from "./visuals.ts";

export const PLAN_JOB = "scenes.plan";
export const DEFAULT_VOICE: Voice = { id: "af_heart", speed: 1 };

const LIMITS = { plan: 24_000, judge: 8_000 };
const PREVIEWS = 6;
const WORDS_PER_SECOND = 2.5;
/** The longest scene a generated clip of at most 15 s can fill (it may be held for 2 s). */
const LONGEST_GENERATED_SECONDS = 17;

export interface PlanningDeps {
  llm: LlmDeps;
  production: ProductionDeps;
  /** Every ready library is searched. */
  stock: StockProvider[];
  generation: GenerationDeps;
  /** Used to download previews and chosen files. */
  fetcher?: typeof fetch;
}

export function latestPlan(deps: PlanningDeps, projectId: string) {
  const plan = deps.llm.db
    .select()
    .from(scenePlans)
    .where(eq(scenePlans.projectId, projectId))
    .orderBy(desc(scenePlans.createdAt))
    .limit(1)
    .get();
  if (!plan) return undefined;
  const scenes = deps.llm.db
    .select()
    .from(plannedScenes)
    .where(eq(plannedScenes.planId, plan.id))
    .orderBy(asc(plannedScenes.position))
    .all()
    .map((row) => ({ id: row.id, key: row.key, data: row.data as SceneData }));
  return { ...plan, job: deps.production.queue.get(plan.jobId)!, scenes };
}

/** A rough upper limit: one call per chapter, and a judgement for each likely footage scene. */
export function planEstimate(llm: LlmDeps, chapters: number, wordCount: number): number | undefined {
  const plan = estimateCall(llm, { inputCharacters: 20_000, maxOutputTokens: LIMITS.plan });
  const judge = estimateCall(llm, { inputCharacters: 4_000, maxOutputTokens: LIMITS.judge, images: PREVIEWS });
  const typical = (production.sceneSeconds.min + production.sceneSeconds.max) / 2;
  // About six scenes in ten ask for footage.
  const judgements = Math.ceil((wordCount / WORDS_PER_SECOND / typical) * 0.6);
  return plan === undefined || judge === undefined ? undefined : plan * chapters + judge * judgements;
}

export function startPlan(deps: PlanningDeps, projectId: string, voice: Voice = DEFAULT_VOICE) {
  const { queue } = deps.production;
  const version = versionsOf(deps.llm.db, projectId)[0];
  if (!version || version.status !== "approved") throw new Error("Approve the script before planning its scenes");
  if (queue.pending([PLAN_JOB], projectId) > 0) throw new Error("The scenes are already being planned");
  const id = randomUUID();
  deps.llm.db.transaction(() => {
    const job = queue.enqueue(PLAN_JOB, { projectId, planId: id }, { maxAttempts: 6 });
    deps.llm.db
      .insert(scenePlans)
      .values({ id, projectId, versionId: version.id, jobId: job.id, voice, createdAt: Date.now() })
      .run();
  });
  return id;
}

/** An explicit request from the owner, so it may repeat a call that was possibly charged. */
export function retryPlan(deps: PlanningDeps, projectId: string): void {
  const plan = latestPlan(deps, projectId);
  if (!plan || (plan.job.status !== "failed" && plan.job.status !== "cancelled")) {
    throw new Error("There is nothing to try again");
  }
  deps.llm.db.update(scenePlans).set({ retryApprovedAt: Date.now() }).where(eq(scenePlans.id, plan.id)).run();
  deps.production.queue.reopen(plan.jobId);
}

const words = (sentences: string[]) => sentences.join(" ").split(/\s+/).length;

/** Splits a footage scene that would outlast most clips into runs of whole sentences. */
function runs(sentences: string[]): string[][] {
  const result: string[][] = [];
  for (const sentence of sentences) {
    const current = result.at(-1);
    if (current && words([...current, sentence]) / WORDS_PER_SECOND <= production.sceneSeconds.max) current.push(sentence);
    else result.push([sentence]);
  }
  return result;
}

/** Makes the planner's answer cover every sentence exactly once, with visuals that render. */
export function toScenes(answer: Plan, sentences: string[], chapter: string, material: string): SceneData[] {
  const ordered = [...answer.scenes].sort((a, b) => a.from - b.from);
  const scenes: SceneData[] = [];
  let next = 0;
  ordered.forEach((proposed, i) => {
    if (next >= sentences.length) return;
    const end = i === ordered.length - 1 ? sentences.length - 1 : Math.min(proposed.to, sentences.length - 1);
    if (end < next) return;
    const spoken = sentences.slice(next, end + 1);
    next = end + 1;
    const title = clip(proposed.title || chapter, 80);
    const card = textCard(chapter, proposed.card || title);
    const base = { chapter, title, transition: proposed.transition, candidates: [], source: "animation" as const };

    if (proposed.show === "footage") {
      const footage: FootageWish = {
        shows: proposed.shows || title,
        queries: proposed.queries.filter((q) => q.trim()).slice(0, 3),
        aiPrompt: proposed.aiPrompt.trim(),
        year: proposed.year.trim(),
        caption: proposed.caption.trim(),
      };
      if (!footage.queries.length) footage.queries = [title];
      for (const run of runs(spoken)) {
        scenes.push({ ...base, sentences: run, visual: card, footage, searched: false });
      }
      return;
    }
    const checked = checkVisual({ template: proposed.show, json: proposed.parameters }, spoken.length, material);
    scenes.push({
      ...base,
      sentences: spoken,
      searched: true,
      visual: "visual" in checked ? checked.visual : card,
      ...("problem" in checked && { note: `The planned ${proposed.show} could not be used: ${checked.problem}.` }),
    });
  });
  // A planner that stopped short still leaves every sentence on screen.
  if (next < sentences.length) {
    const rest = sentences.slice(next);
    scenes.push({
      chapter,
      title: chapter,
      transition: "fade",
      sentences: rest,
      visual: textCard(chapter, chapter),
      source: "animation",
      searched: true,
      candidates: [],
    });
  }
  return scenes;
}

async function planChapter(
  deps: PlanningDeps,
  plan: NonNullable<ReturnType<typeof latestPlan>>,
  signal: AbortSignal,
): Promise<void> {
  const { db } = deps.llm;
  const version = versionsOf(db, plan.projectId).find((v) => v.id === plan.versionId)!;
  const chapters = chaptersOf(deps, plan.versionId);
  const index = plan.chaptersPlanned;
  const chapter = chapters[index]!;
  const sentences = chapter.paragraphs.flatMap((p) => splitSentences(p.text));
  const facts = chapter.facts as Fact[];
  const answer = await callStep(deps.llm, {
    purpose: `plan:${plan.id}:${index}`,
    projectId: plan.projectId,
    system: SYSTEM,
    prompt: planPrompt({
      documentary: version.title,
      chapter: chapter.title,
      position: index,
      chapters: chapters.length,
      sentences,
      facts: facts.map((f) => `${f.id} [${f.kind}] ${f.statement}`),
      notes: chapter.notes,
    }),
    schema: planSchema,
    maxOutputTokens: LIMITS.plan,
    signal,
    approvedAt: plan.retryApprovedAt ?? undefined,
  });
  const material = [chapter.title, ...sentences, ...facts.flatMap((f) => [f.statement, f.quote])].join("\n");
  const scenes = toScenes(answer, sentences, chapter.title, material);
  // Tags are an improvement, not a requirement: a failure here must not repeat the plan call.
  let spoken: string[] | undefined;
  try {
    spoken = await directDelivery(deps.llm, {
      purpose: `delivery:${plan.id}:${index}`,
      projectId: plan.projectId,
      voice: plan.voice as Voice,
      sentences,
      signal,
      approvedAt: plan.retryApprovedAt ?? undefined,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    deps.production.log?.(`delivery tags skipped for chapter ${index + 1}: ${(error as Error).message}`);
  }
  // Scenes cover the sentences once each, in order.
  let next = 0;
  for (const scene of scenes) {
    if (spoken) scene.spoken = spoken.slice(next, next + scene.sentences.length);
    next += scene.sentences.length;
  }
  db.transaction(() => {
    scenes.forEach((data, n) => {
      db.insert(plannedScenes)
        .values({ id: randomUUID(), planId: plan.id, position: index * 1000 + n, key: `c${index + 1}-s${n + 1}`, data })
        .run();
    });
    db.update(scenePlans).set({ chaptersPlanned: index + 1 }).where(eq(scenePlans.id, plan.id)).run();
  });
}

function saveScene(deps: PlanningDeps, id: string, data: SceneData): void {
  deps.llm.db.update(plannedScenes).set({ data }).where(eq(plannedScenes.id, id)).run();
}

async function measure(deps: PlanningDeps, projectId: string, key: string, sentences: string[], voice: Voice, signal?: AbortSignal, spoken?: string[]) {
  createProjectFolders(deps.production.dataDir, projectId);
  const audio = await ensureNarration(deps.production, projectId, key, voice, sentences, signal, spoken);
  return buildTimeline([{ id: key, ...audio }], 30).scenes[0]!.frames / 30;
}

/** Footage may be slowed to 0.8x and its last frame held for 2 s (see render/clip.ts). */
const longEnough = (available: number | undefined, needed: number) =>
  available === undefined || available * 1.25 + 2 >= needed;

async function search(deps: PlanningDeps, queries: string[], kind: StockKind, signal?: AbortSignal) {
  const found: StockItem[] = [];
  const errors = new Set<string>();
  const seen = new Set<string>();
  const perProvider = await Promise.all(
    deps.stock
      .filter((p) => p.ready())
      .map(async (provider) => {
        const items: StockItem[] = [];
        for (const query of queries) {
          try {
            items.push(...(await provider.search(query, kind, signal)));
          } catch (error) {
            if (signal?.aborted) throw error;
            errors.add(`${provider.name}: ${(error as Error).message}`);
          }
        }
        return items;
      }),
  );
  // Taken in turn, so one library cannot crowd out the others.
  for (let i = 0; perProvider.some((items) => i < items.length); i++) {
    for (const items of perProvider) {
      const item = items[i];
      if (item && !seen.has(item.pageUrl)) {
        seen.add(item.pageUrl);
        found.push(item);
      }
    }
  }
  return { found, errors: [...errors] };
}

/** Compares candidates with what the scene needs; returns them best first. */
async function judge(
  deps: PlanningDeps,
  plan: NonNullable<ReturnType<typeof latestPlan>>,
  purpose: string,
  scene: SceneData,
  items: StockItem[],
  signal: AbortSignal,
): Promise<Candidate[]> {
  const pictured = selectModel(deps.llm).provider.supportsImages === true;
  let shown = items.slice(0, PREVIEWS);
  let images;
  if (pictured) {
    const stock = { db: deps.llm.db, dataDir: deps.production.dataDir, fetcher: deps.fetcher };
    const previews = await Promise.all(shown.map((item) => fetchPreview(stock, item.previewUrl, signal)));
    shown = shown.filter((_, i) => previews[i]);
    images = previews.filter((p) => p !== undefined);
  }
  if (!shown.length) return [];
  const answer = await callStep(deps.llm, {
    purpose,
    projectId: plan.projectId,
    system: SYSTEM,
    prompt: judgePrompt(scene.footage!.shows, scene.sentences.join(" "), shown, pictured),
    images,
    schema: judgeSchema,
    maxOutputTokens: LIMITS.judge,
    signal,
    approvedAt: plan.retryApprovedAt ?? undefined,
  });
  return shown
    .map((item, i) => ({ ...item, score: answer.scores[i] ?? (answer.best === i + 1 ? GOOD_SCORE : 0) }))
    .sort((a, b) => b.score - a.score);
}

export function clipVisual(item: Media): Visual {
  return visualSchema.parse({ template: "clip", source: mediaReference(item) });
}

function photoVisual(item: Media, footage: FootageWish): Visual {
  return visualSchema.parse({
    template: "photo",
    slides: [
      {
        image: { file: mediaReference(item), credit: item.credit },
        layout: "full",
        year: footage.year,
        caption: clip(footage.caption || footage.shows, 90),
      },
    ],
  });
}

/** Downloads a candidate and puts it in the scene. */
export async function useCandidate(deps: PlanningDeps, scene: SceneData, item: Candidate, signal?: AbortSignal): Promise<SceneData> {
  const media = await importStock(
    { db: deps.llm.db, dataDir: deps.production.dataDir, fetcher: deps.fetcher },
    item,
    signal,
  );
  if (media.kind === "video") {
    if (!longEnough(media.durationSeconds ?? undefined, scene.seconds ?? 0)) {
      throw new Error(`The footage is ${media.durationSeconds!.toFixed(1)}s, too short for a ${scene.seconds!.toFixed(1)}s scene`);
    }
    return { ...scene, visual: clipVisual(media), source: "stock", note: undefined };
  }
  // A dated still is shown as a photograph; without a year, as a cover card.
  const visual = scene.footage?.year
    ? photoVisual(media, scene.footage)
    : visualSchema.parse({ template: "title", title: scene.title, image: { file: mediaReference(media), credit: media.credit } });
  return { ...scene, visual, source: "stock", note: undefined };
}

async function fillScene(
  deps: PlanningDeps,
  plan: NonNullable<ReturnType<typeof latestPlan>>,
  row: { id: string; key: string; data: SceneData },
  signal: AbortSignal,
): Promise<void> {
  const scene = row.data;
  const footage = scene.footage!;
  const seconds = await measure(deps, plan.projectId, row.key, scene.sentences, plan.voice as Voice, signal, scene.spoken);
  let data: SceneData = { ...scene, seconds, searched: true };

  // What other scenes already show is not offered again.
  const used = new Set(
    plan.scenes.flatMap((s) => (s.data.source === "stock" ? [s.data.candidates[0]?.pageUrl] : [])),
  );
  const fresh = (items: StockItem[]) => items.filter((item) => !used.has(item.pageUrl));
  const notes: string[] = [];

  for (const kind of footage.year ? (["video", "image"] as const) : (["video"] as const)) {
    const { found, errors } = await search(deps, footage.queries, kind, signal);
    notes.push(...errors);
    const usable = fresh(found).filter(
      (item) => item.width >= 960 && (kind === "image" || longEnough(item.durationSeconds, seconds)),
    );
    const ranked = await judge(deps, plan, `judge:${plan.id}:${row.key}:${kind}`, data, usable, signal);
    // Kept for review even when none is good enough.
    data = { ...data, candidates: [...data.candidates, ...ranked] };
    for (const candidate of ranked.filter((c) => c.score! >= GOOD_SCORE)) {
      try {
        const chosen = await useCandidate(deps, data, candidate, signal);
        data = { ...chosen, candidates: [candidate, ...data.candidates.filter((c) => c !== candidate)] };
        break;
      } catch (error) {
        if (signal.aborted) throw error;
        notes.push((error as Error).message);
      }
    }
    if (data.source === "stock") break;
  }

  if (data.source !== "stock") {
    const suggested = plan.scenes.filter((s) => s.data.ai).length;
    if (footage.aiPrompt && seconds <= LONGEST_GENERATED_SECONDS && suggested < getVideoSettings(deps.llm.db).maxApprovedClipsPerProject) {
      data = { ...data, ai: { prompt: footage.aiPrompt } };
      notes.unshift("No good library footage. A generated clip is suggested.");
    } else {
      notes.unshift("No good library footage. A text card stands in.");
    }
  }
  saveScene(deps, row.id, { ...data, note: notes.join(" ") || undefined });
}

export function planningHandlers(deps: PlanningDeps): Record<string, JobHandler> {
  return {
    [PLAN_JOB]: async ({ job, signal, cancelRequested }): Promise<JobResult> => {
      if (cancelRequested) return { status: "cancelled" };
      const { projectId } = job.payload as { projectId: string };
      const plan = latestPlan(deps, projectId);
      // Replaced by a newer plan.
      if (!plan || plan.jobId !== job.id) return { status: "done" };
      if (!deps.llm.db.select().from(projects).where(eq(projects.id, projectId)).get()) {
        throw new NonRetryableError("This documentary no longer exists");
      }
      const again: JobResult = { status: "wait", delayMs: 0 };
      if (plan.chaptersPlanned < chaptersOf(deps, plan.versionId).length) {
        await planChapter(deps, plan, signal);
        return again;
      }
      const next = plan.scenes.find((s) => !s.data.searched);
      if (!next) return { status: "done" };
      await fillScene(deps, plan, next, signal);
      return again;
    },
  };
}

// The owner's changes to a planned scene.

export function findScene(deps: PlanningDeps, projectId: string, key: string) {
  const plan = latestPlan(deps, projectId);
  const scene = plan?.scenes.find((s) => s.key === key);
  if (!plan || !scene) throw new Error("Unknown scene");
  if (plan.job.status === "queued" || plan.job.status === "running") {
    throw new Error("Wait until planning has finished before changing scenes");
  }
  return { plan, scene };
}

export const changeScene = saveScene;

export async function chooseCandidate(deps: PlanningDeps, projectId: string, key: string, index: number): Promise<void> {
  const { plan, scene } = findScene(deps, projectId, key);
  const candidate = scene.data.candidates[index];
  if (!candidate) throw new Error("Unknown candidate");
  const seconds = scene.data.seconds ?? (await measure(deps, projectId, key, scene.data.sentences, plan.voice as Voice, undefined, scene.data.spoken));
  const chosen = await useCandidate(deps, { ...scene.data, seconds }, candidate);
  saveScene(deps, scene.id, { ...chosen, candidates: [candidate, ...scene.data.candidates.filter((_, i) => i !== index)] });
}

/** The owner's own search. Free: the candidates are listed for them, not judged by a model. */
export async function searchScene(deps: PlanningDeps, projectId: string, key: string, query: string, kind: StockKind): Promise<void> {
  const { plan, scene } = findScene(deps, projectId, key);
  const seconds = scene.data.seconds ?? (await measure(deps, projectId, key, scene.data.sentences, plan.voice as Voice, undefined, scene.data.spoken));
  const { found, errors } = await search(deps, [query], kind);
  const usable = found.filter((i) => kind === "image" || longEnough(i.durationSeconds, seconds)).slice(0, 12);
  const keep = scene.data.source === "stock" ? scene.data.candidates.slice(0, 1) : [];
  const footage = scene.data.footage ?? { shows: scene.data.title, queries: [query], aiPrompt: "", year: "", caption: "" };
  saveScene(deps, scene.id, {
    ...scene.data,
    seconds,
    footage,
    candidates: [...keep, ...usable.filter((i) => i.pageUrl !== keep[0]?.pageUrl).map((i) => ({ ...i, score: null }))],
    note: errors.join(" ") || (usable.length ? undefined : `Nothing long enough was found for "${query}".`),
  });
}

/** Replaces the picture with a template the owner wrote, or the plain card. */
export function setVisual(deps: PlanningDeps, projectId: string, key: string, input?: unknown): void {
  const { scene } = findScene(deps, projectId, key);
  const visual = input === undefined ? textCard(scene.data.chapter, scene.data.title) : visualSchema.parse(input);
  if (cuesIn(visual).some((cue) => cue >= scene.data.sentences.length)) {
    throw new Error(`This scene has ${scene.data.sentences.length} sentences; a cue points past them`);
  }
  saveScene(deps, scene.id, { ...scene.data, visual, source: "animation", note: undefined });
}
