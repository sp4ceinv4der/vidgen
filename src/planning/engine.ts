// From an approved script to scenes ready for production, as a job that saves after every step:
// each chapter is divided into scenes, then each footage scene is narrated (to know how long it
// lasts), searched for in the libraries, and judged. Where nothing is good enough, a generated
// clip is only suggested; sending it is the owner's decision (see clips.ts).
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import { aiCalls, generations, plannedScenes, projects, scenePlans, settings } from "../db/schema.ts";
import type { JobQueue } from "../jobs/queue.ts";
import { importReceiptKey, stagedPlanKey, validateHandoff } from "./handoff.ts";
import { NonRetryableError, type JobHandler, type JobResult } from "../jobs/worker.ts";
import { fetchPreview, importStock } from "../media/stock.ts";
import { addMedia, listMedia, mediaReference, type Media } from "../media/library.ts";
import type { Cutter, Segmenter } from "../media/cutout.ts";
import { createProjectFolders } from "../paths.ts";
import { production } from "../production/config.ts";
import { getVideoSettings } from "../pricing/budget.ts";
import { ensureNarration, type ProductionDeps } from "../production/pipeline.ts";
import { buildTimeline } from "../production/timeline.ts";
import { SAME_SUBJECT } from "../production/quality.ts";
import { overlap, stems } from "../words.ts";
import type { StockItem, StockKind, StockProvider } from "../providers/stock/types.ts";
import { cuesIn, visualSchema, type Visual } from "../render/templates.ts";
import { chaptersOf } from "../scriptwriting/factcheck.ts";
import { versionsOf } from "../scriptwriting/editing.ts";
import type { Fact } from "../scriptwriting/model.ts";
import { SYSTEM } from "../scriptwriting/prompts.ts";
import { splitSentences } from "../scriptwriting/sentences.ts";
import { callStep, estimateCall, selectModel, type LlmDeps } from "../services/llm.ts";
import type { GenerationDeps } from "../services/generation.ts";
import { takenShots } from "./shots.ts";
import {
  GOOD_SCORE,
  judgePrompt,
  judgeSchema,
  placementPrompt,
  placementSchema,
  planPrompt,
  planSchema,
  type Candidate,
  type FootageWish,
  type Plan,
  type SceneData,
} from "./model.ts";
import { directDelivery, type Voice } from "./delivery.ts";
import { findLogo, frameColour, isLight } from "../media/logos.ts";
import { findPortrait } from "../media/people.ts";
import { findPlacePhoto } from "../media/places.ts";
import { findPhotoSubject } from "../media/subject.ts";
import { imagePath } from "../render/page.ts";
import { checkVisual, clip, FIGURES, textCard } from "./visuals.ts";

export const PLAN_JOB = "scenes.plan";
export const IMPORT_PLAN_JOB = "scenes.import";
export const PLAN_TYPES = [PLAN_JOB, IMPORT_PLAN_JOB];
export const DEFAULT_VOICE: Voice = { id: "af_heart", speed: 1 };

const LIMITS = { plan: 24_000, judge: 8_000 };
const PREVIEWS = 6;
const WORDS_PER_SECOND = 2.5;
/** The longest scene a generated clip of at most 15 s can fill (it may be held for 2 s). */
export const LONGEST_GENERATED_SECONDS = 17;

export interface PlanningDeps {
  llm: LlmDeps;
  production: ProductionDeps;
  /** Every ready library is searched. */
  stock: StockProvider[];
  generation: GenerationDeps;
  /** Used to download previews and chosen files. */
  fetcher?: typeof fetch;
  /** Lifts subjects out of photographs for the cards; without it they are shown whole. */
  cutter?: Cutter;
  /** Finds the main subject of a frame, to place and outline animations over footage. */
  segmenter?: Segmenter;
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
  return enqueuePlan(deps.llm, deps.production.queue, projectId, voice, PLAN_JOB);
}

/** Only an exact approved version can consume its staged plan, once. Called inside the approval transaction. */
export function startStagedPlan(llm: LlmDeps, queue: JobQueue, projectId: string, versionId: string) {
  const { db } = llm;
  if (!db.select({ key: settings.key }).from(settings).where(eq(settings.key, stagedPlanKey(versionId))).get()) return;
  if (db.select().from(scenePlans).where(eq(scenePlans.projectId, projectId)).get()) return;
  return enqueuePlan(llm, queue, projectId, DEFAULT_VOICE, IMPORT_PLAN_JOB);
}

function enqueuePlan(llm: LlmDeps, queue: JobQueue, projectId: string, voice: Voice, type: typeof PLAN_JOB | typeof IMPORT_PLAN_JOB) {
  const version = versionsOf(llm.db, projectId)[0];
  if (!version || version.status !== "approved") throw new Error("Approve the script before planning its scenes");
  if (queue.pending(PLAN_TYPES, projectId) > 0) throw new Error("The scenes are already being planned");
  const id = randomUUID();
  llm.db.transaction(() => {
    const job = queue.enqueue(type, { projectId, planId: id }, { maxAttempts: 6 });
    llm.db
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
export function toScenes(
  answer: Plan,
  sentences: string[],
  chapter: string,
  material: string,
): SceneData[] {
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
    const subject = proposed.subject.trim().slice(0, 60);
    const needsFigure = proposed.show in FIGURES;
    if (needsFigure && !subject && "visual" in checked) {
      checked.visual = card;
      scenes.push({ ...base, sentences: spoken, searched: true, visual: card, note: `The planned ${proposed.show} named nobody.` });
      return;
    }
    scenes.push({
      ...base,
      sentences: spoken,
      searched: true,
      visual: "visual" in checked ? checked.visual : card,
      ...("visual" in checked && needsFigure && { figure: { kind: FIGURES[proposed.show as keyof typeof FIGURES], name: subject } }),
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

const shownBy = (visual: Visual) =>
  visual.template === "clip" ? visual.source : visual.template === "photo" ? visual.slides[0]!.image.file : visual.template === "title" ? visual.image?.file : undefined;

/** Footage may be slowed to 0.8x and its last frame held for 2 s (see render/clip.ts). */
const covers = (seconds: number) => seconds * 1.25 + 2;
export const longEnough = (available: number | undefined, needed: number) => available === undefined || covers(available) >= needed;

/**
 * What there is to use again: the footage earlier plans of this documentary put on screen, with
 * what was said over it, and every generated clip the owner ever approved, for any documentary.
 */
function earlierFootage(deps: PlanningDeps, projectId: string, planId: string) {
  const { db } = deps.llm;
  const library = new Map(
    listMedia(db)
      .filter((m) => m.kind !== "audio")
      .map((m) => [mediaReference(m), m]),
  );
  // A generated clip that was later turned down is not offered again.
  const made = db.select().from(generations).all();
  const refused = new Set(made.filter((g) => g.reviewStatus !== "approved").map((g) => g.id));
  const approved = new Set(made.filter((g) => g.reviewStatus === "approved").map((g) => g.id));
  const rows = db
    .select({ data: plannedScenes.data })
    .from(plannedScenes)
    .innerJoin(scenePlans, eq(plannedScenes.planId, scenePlans.id))
    .where(and(eq(scenePlans.projectId, projectId), ne(scenePlans.id, planId)))
    .all();
  const found = new Map<string, { media: Media; over: string }>();
  for (const row of rows) {
    const data = row.data as SceneData;
    const reference = shownBy(data.visual);
    const media = reference ? library.get(reference) : undefined;
    if (!media || (media.generationId && refused.has(media.generationId))) continue;
    found.set(reference!, { media, over: clip(data.sentences.join(" "), 140) });
  }
  for (const [reference, media] of library) {
    if (media.generationId && approved.has(media.generationId) && !found.has(reference)) found.set(reference, { media, over: "" });
  }
  // A fixed order, so an id means the same file for every chapter.
  return [...found].sort(([a], [b]) => a.localeCompare(b)).map(([reference, item], i) => ({ id: `R${i + 1}`, reference, ...item }));
}

/** The scene showing footage the documentary already had. */
function withKept(scene: SceneData, kept: Media): SceneData {
  // A still gets no year or caption: those wished for this scene may not be true of it.
  const visual =
    kept.kind === "video"
      ? clipVisual(kept)
      : visualSchema.parse({ template: "title", title: scene.title, image: { file: mediaReference(kept), credit: kept.credit } });
  return {
    ...scene,
    visual,
    source: kept.generationId ? "ai" : "stock",
    ai: kept.generationId ? { prompt: kept.description, generationId: kept.generationId } : undefined,
    searched: true,
    note: undefined,
  };
}

const placementPurpose = (planId: string) => `place:${planId}`;

/**
 * Once every chapter is planned, and before anything new is searched for, one strict comparison of
 * all the scenes with all there is to use again. Only a real fit is placed.
 */
async function placeLibrary(deps: PlanningDeps, plan: NonNullable<ReturnType<typeof latestPlan>>, signal: AbortSignal): Promise<boolean> {
  const done = deps.llm.db
    .select()
    .from(aiCalls)
    .where(and(eq(aiCalls.purpose, placementPurpose(plan.id)), eq(aiCalls.status, "succeeded")))
    .get();
  if (done) return false;
  const library = earlierFootage(deps, plan.projectId, plan.id);
  // Scenes waiting for footage, and plain text cards. Maps, charts and titles stay.
  const open = plan.scenes.filter(({ data }) => (data.footage ? !data.searched : data.visual.template === "kinetic"));
  if (!library.length || !open.length) return false;
  const answer = await callStep(deps.llm, {
    purpose: placementPurpose(plan.id),
    projectId: plan.projectId,
    system: SYSTEM,
    prompt: placementPrompt(
      open.map((s) => ({ key: s.key, seconds: words(s.data.sentences) / WORDS_PER_SECOND, narration: s.data.sentences.join(" ") })),
      library.map((m) => ({
        id: m.id,
        shows: clip(m.media.description, 160),
        over: m.over,
        seconds: m.media.kind === "video" && m.media.durationSeconds ? covers(m.media.durationSeconds) : undefined,
      })),
    ),
    schema: placementSchema,
    maxOutputTokens: LIMITS.plan,
    signal,
    approvedAt: plan.retryApprovedAt ?? undefined,
  });
  const taken = new Set<string>();
  for (const placement of answer.placements) {
    const item = library.find((m) => m.id === placement.picture);
    const row = open.find((s) => s.key === placement.scene);
    if (!item || !row || taken.has(item.id) || taken.has(row.key)) continue;
    taken.add(item.id).add(row.key);
    if (row.data.footage) {
      // Measured, and checked for length, when the scene is filled.
      saveScene(deps, row.id, { ...row.data, footage: { ...row.data.footage, reuse: item.reference } });
      continue;
    }
    const seconds = await measure(deps, plan.projectId, row.key, row.data.sentences, plan.voice as Voice, signal, row.data.spoken);
    if (item.media.kind === "video" && !longEnough(item.media.durationSeconds ?? undefined, seconds)) continue;
    saveScene(deps, row.id, withKept({ ...row.data, seconds }, item.media));
  }
  return true;
}

/**
 * Finds the pictures of the people and companies the planner named. A picture is only used when
 * a free library has one whose file is named for the subject; otherwise the scene is a text card.
 */
async function withFigures(deps: PlanningDeps, scenes: SceneData[], signal: AbortSignal): Promise<SceneData[]> {
  const lookup = { db: deps.llm.db, dataDir: deps.production.dataDir, fetcher: deps.fetcher };
  const out: SceneData[] = [];
  for (const scene of scenes) {
    const { figure, visual } = scene;
    if (!figure || (visual.template !== "portrait" && visual.template !== "brand" && visual.template !== "place" && visual.template !== "outline")) {
      out.push(scene);
      continue;
    }
    let found: Media | undefined;
    try {
      found =
        figure.kind === "person"
          ? await findPortrait(lookup, deps.stock, figure.name, signal)
          : figure.kind === "place" || figure.kind === "object"
            ? await findPlacePhoto(lookup, deps.stock, figure.name, signal)
            : await findLogo(lookup, deps.stock, figure.name, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      deps.production.log?.(`no picture of ${figure.name}: ${(error as Error).message}`);
    }
    const { figure: _done, ...rest } = scene;
    if (!found || found.kind !== "image") {
      out.push({ ...rest, visual: textCard(scene.chapter, scene.title), note: `No free picture of ${figure.name} was found, so this is a text card.` });
      continue;
    }
    const picture = { file: mediaReference(found), credit: found.credit };
    if (visual.template === "outline") {
      // The subject's own edge, found on the picture; without the local model a loose loop is drawn round the box.
      let seen: Awaited<ReturnType<typeof findPhotoSubject>>;
      if (deps.segmenter) {
        try {
          seen = await findPhotoSubject(deps.segmenter, imagePath(mediaReference(found), deps.production.dataDir), signal);
        } catch (error) {
          if (signal.aborted) throw error;
          deps.production.log?.(`no outline of ${figure.name}: ${(error as Error).message}`);
        }
      }
      out.push({ ...rest, visual: { ...visual, picture, ...(seen && { outline: seen.outline, box: seen.box }) } });
      continue;
    }
    out.push({
      ...rest,
      visual:
        visual.template === "place"
          ? { ...visual, picture }
          : visual.template === "portrait"
          ? { ...visual, picture: { ...picture, cutout: false }, name: visual.name ?? figure.name }
          : { ...visual, picture, name: visual.name || figure.name, frame: await frameColour(deps.production.dataDir, found.relativePath), card: (await isLight(deps.production.dataDir, found.relativePath)) ? "dark" : "light", showName: await isLight(deps.production.dataDir, found.relativePath) },
    });
  }
  return out;
}

const tally = (ids: string[]) => ids.reduce<Record<string, number>>((count, id) => ({ ...count, [id]: (count[id] ?? 0) + 1 }), {});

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
      used: tally(plan.scenes.map((s) => (s.data.footage ? "footage" : s.data.visual.template))),
      documentary: version.title,
      chapter: chapter.title,
      position: index,
      chapters: chapters.length,
      sentences,
      facts: facts.map((f) => `${f.id} [${f.kind}] ${f.statement}`),
      notes: chapter.notes,
      shots: takenShots(db, plan.projectId, plan.scenes.flatMap((s) => s.data.footage?.aiPrompt || [])),
    }),
    schema: planSchema,
    maxOutputTokens: LIMITS.plan,
    signal,
    approvedAt: plan.retryApprovedAt ?? undefined,
  });
  const material = [chapter.title, ...sentences, ...facts.flatMap((f) => [f.statement, f.quote])].join("\n");
  const scenes = await withFigures(deps, toScenes(answer, sentences, chapter.title, material), signal);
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
  savePlannedChapter(db, plan.id, index, scenes);
}

function savePlannedChapter(db: LlmDeps["db"], planId: string, index: number, scenes: SceneData[]) {
  db.transaction(() => {
    scenes.forEach((data, n) => {
      db.insert(plannedScenes)
        .values({ id: randomUUID(), planId, position: index * 1000 + n, key: `c${index + 1}-s${n + 1}`, data })
        .run();
    });
    db.update(scenePlans).set({ chaptersPlanned: index + 1 }).where(eq(scenePlans.id, planId)).run();
  });
}

function saveScene(deps: PlanningDeps, id: string, data: SceneData): void {
  deps.llm.db.update(plannedScenes).set({ data }).where(eq(plannedScenes.id, id)).run();
}

export async function measure(deps: PlanningDeps, projectId: string, key: string, sentences: string[], voice: Voice, signal?: AbortSignal, spoken?: string[]) {
  createProjectFolders(deps.production.dataDir, projectId);
  const audio = await ensureNarration(deps.production, projectId, key, voice, sentences, signal, spoken);
  return buildTimeline([{ id: key, ...audio }], 30).scenes[0]!.frames / 30;
}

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
  already: string[] = [],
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
    prompt: judgePrompt(scene.footage!.shows, scene.sentences.join(" "), shown, pictured, already),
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

/** Years at least this far back are history: a photograph of the time beats modern footage. */
const HISTORY_YEARS = 15;

/**
 * Which libraries to search, in order. A scene dated well in the past looks for a period
 * photograph first; one dated recently, or not at all, for footage.
 */
export function searchOrder(year: string, now = new Date()): ("video" | "image")[] {
  if (!year.trim()) return ["video"];
  const first = /\b(\d{4})/.exec(year);
  const past = first ? Number(first[1]) <= now.getFullYear() - HISTORY_YEARS : false;
  return past ? ["image", "video"] : ["video", "image"];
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
        ...(footage.year.trim() && { year: footage.year }),
        caption: clip(footage.caption || footage.shows, 90),
      },
    ],
  });
}

/** Downloads a candidate and puts it in the scene. */
export async function useCandidate(deps: PlanningDeps, scene: SceneData, item: Candidate, signal?: AbortSignal, allowShort = false): Promise<SceneData> {
  const media = await importStock(
    { db: deps.llm.db, dataDir: deps.production.dataDir, fetcher: deps.fetcher },
    item,
    signal,
  );
  if (media.kind === "video") {
    const short = !longEnough(media.durationSeconds ?? undefined, scene.seconds ?? 0);
    if (short && !allowShort) {
      throw new Error(`The footage is ${media.durationSeconds!.toFixed(1)}s, too short for a ${scene.seconds!.toFixed(1)}s scene`);
    }
    // Chosen by the owner and too short: it plays, then an animation fills the rest.
    return { ...scene, visual: short ? { ...clipVisual(media), fill: true } as Visual : clipVisual(media), source: "stock", note: undefined };
  }
  // A still is shown as a photograph, with its date when it has one.
  const footage = scene.footage ?? { shows: scene.title, queries: [], aiPrompt: "", year: "", caption: "" };
  return { ...scene, visual: photoVisual(media, footage), source: "stock", note: undefined };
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
  const earlier = earlierFootage(deps, plan.projectId, plan.id);
  const notes: string[] = [];

  const kept = earlier.find((item) => item.reference === footage.reuse)?.media;
  if (kept) {
    if (kept.kind === "image" || longEnough(kept.durationSeconds ?? undefined, seconds)) {
      saveScene(deps, row.id, withKept(data, kept));
      return;
    }
    notes.push("The earlier footage for this is too short for the scene.");
  }

  // What other scenes of this plan show, or are about to, is not offered again. Footage from
  // earlier plans competes with the rest: leaving it out would give each new plan only leftovers.
  const others = plan.scenes.filter((s) => s.id !== row.id);
  const taken = new Set(others.flatMap((s) => [shownBy(s.data.visual), s.data.footage?.reuse]));
  const used = new Set([
    ...others.flatMap((s) => (s.data.source === "stock" ? [s.data.candidates[0]?.pageUrl] : [])),
    ...listMedia(deps.llm.db).flatMap((m) => (taken.has(mediaReference(m)) ? [m.sourceUrl] : [])),
  ]);
  const fresh = (items: StockItem[]) => items.filter((item) => !used.has(item.pageUrl));

  // What the rest of the video shows: a clip described like one of those is the same kind of shot
  // again and is not offered; the judge is told about the rest so it can see a look-alike.
  const already = others.flatMap((s) => (s.data.source === "stock" && s.data.candidates[0] ? [s.data.candidates[0].title] : []));
  const shownWords = already.map(stems);
  const unlike = (item: StockItem) => !shownWords.some((words) => overlap(stems(item.title), words) >= SAME_SUBJECT);
  for (const kind of searchOrder(footage.year)) {
    const { found, errors } = await search(deps, footage.queries, kind, signal);
    notes.push(...errors);
    const usable = fresh(found).filter(
      (item) => item.width >= 960 && unlike(item) && (kind === "image" || longEnough(item.durationSeconds, seconds)),
    );
    const ranked = await judge(deps, plan, `judge:${plan.id}:${row.key}:${kind}`, data, usable, signal, already);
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

// Staged jobs never enter the model, library placement or stock-search steps, even on recovery.
function applyStagedPlan(deps: PlanningDeps, plan: NonNullable<ReturnType<typeof latestPlan>>) {
  const { db } = deps.llm;
  db.transaction(() => {
    const version = versionsOf(db, plan.projectId)[0];
    if (version?.id !== plan.versionId || version.status !== "approved") {
      throw new NonRetryableError("Staged plan no longer matches the latest approved script");
    }
    // All chapters commit together. The worker may have stopped before acknowledging success.
    if (plan.chaptersPlanned > 0) return;
    const key = stagedPlanKey(version.id);
    const staged = db.select().from(settings).where(eq(settings.key, key)).get();
    if (!staged) throw new NonRetryableError("Missing staged scene plan");
    const digest = createHash("sha256").update(JSON.stringify(staged.value)).digest("hex");
    const receipt = db.select().from(settings).where(eq(settings.key, importReceiptKey(digest))).get();
    if ((receipt?.value as { versionId?: string } | undefined)?.versionId !== version.id) {
      throw new NonRetryableError("Staged plan differs from the owner-approved artifact");
    }
    const { handoff, scenes } = validateHandoff(staged.value);
    const chapters = chaptersOf(deps, version.id);
    if (chapters.length !== scenes.length || chapters.some((chapter, i) =>
      chapter.title !== handoff.chapters[i]!.title || chapter.paragraphs.length !== scenes[i]!.length ||
      chapter.paragraphs.some((p, j) => p.text !== handoff.chapters[i]!.scenes[j]!.text))) {
      throw new NonRetryableError("Staged narration differs from the approved script");
    }
    scenes.forEach((chapter, index) => savePlannedChapter(db, plan.id, index, chapter));
    db.delete(settings).where(eq(settings.key, key)).run();
  }, { behavior: "immediate" });
}

export function planningHandlers(deps: PlanningDeps): Record<string, JobHandler> {
  return {
    [IMPORT_PLAN_JOB]: async ({ job, cancelRequested }) => {
      if (cancelRequested) return { status: "cancelled" };
      const { projectId } = job.payload as { projectId: string };
      const plan = latestPlan(deps, projectId);
      if (plan?.jobId === job.id) applyStagedPlan(deps, plan);
      return { status: "done" };
    },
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
      if (await placeLibrary(deps, plan, signal)) return again;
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

/** Choosing another picture withdraws a replacement that was asked for but never sent. */
const unsent = (ai: SceneData["ai"]) => (ai?.replace && !ai.generationId ? undefined : ai);

export async function chooseCandidate(deps: PlanningDeps, projectId: string, key: string, index: number): Promise<void> {
  const { plan, scene } = findScene(deps, projectId, key);
  const candidate = scene.data.candidates[index];
  if (!candidate) throw new Error("Unknown candidate");
  const seconds = scene.data.seconds ?? (await measure(deps, projectId, key, scene.data.sentences, plan.voice as Voice, undefined, scene.data.spoken));
  const chosen = await useCandidate(deps, { ...scene.data, seconds }, candidate, undefined, true);
  saveScene(deps, scene.id, {
    ...chosen,
    ai: unsent(scene.data.ai),
    candidates: [candidate, ...scene.data.candidates.filter((_, i) => i !== index)],
  });
}

/** What the owner says about footage they found online: where it is, where it came from and its licence. */
export interface FoundFootage {
  /** A direct https link to the file itself (mp4, webm, mov, jpg or png), not the page that shows it. */
  fileUrl: string;
  /** The page it was found on, where its licence can be checked. */
  pageUrl: string;
  licence: StockItem["licence"];
  credit: string;
  description: string;
}

/** Downloads footage or a picture the owner found online, files it with its licence and credit, and shows it in the scene. */
export async function useFoundFootage(deps: PlanningDeps, projectId: string, key: string, found: FoundFootage, signal?: AbortSignal): Promise<void> {
  const { plan, scene } = findScene(deps, projectId, key);
  const seconds = scene.data.seconds ?? (await measure(deps, projectId, key, scene.data.sentences, plan.voice as Voice, undefined, scene.data.spoken));
  const item: Candidate = {
    provider: "owner", kind: "video", pageUrl: found.pageUrl, fileUrl: found.fileUrl, previewUrl: "", title: found.description,
    width: 0, height: 0, origin: "stock", licence: found.licence, credit: found.credit, score: null,
  };
  const chosen = await useCandidate(deps, { ...scene.data, seconds }, item, signal, true);
  saveScene(deps, scene.id, { ...chosen, ai: unsent(scene.data.ai), candidates: [item, ...scene.data.candidates.filter((c) => c.pageUrl !== item.pageUrl)] });
}

/** Footage or a picture the owner uploaded: filed as their own, and shown in the scene. */
export async function useUploadedFile(deps: PlanningDeps, projectId: string, key: string, file: string, originalName: string): Promise<void> {
  const { plan, scene } = findScene(deps, projectId, key);
  const seconds = scene.data.seconds ?? (await measure(deps, projectId, key, scene.data.sentences, plan.voice as Voice, undefined, scene.data.spoken));
  const media = await addMedia({ db: deps.llm.db, dataDir: deps.production.dataDir }, file, {
    origin: "own", licence: "own", credit: "Own footage", description: originalName.replace(/\.[^.]+$/, "").slice(0, 200) || "Uploaded by the owner",
  });
  if (media.kind === "audio") throw new Error("Upload a video or a picture, not sound.");
  let chosen: SceneData;
  if (media.kind === "video") {
    const short = !longEnough(media.durationSeconds ?? undefined, seconds);
    chosen = { ...scene.data, seconds, visual: short ? ({ ...clipVisual(media), fill: true } as Visual) : clipVisual(media), source: "stock", note: undefined };
  } else {
    const footage = scene.data.footage ?? { shows: scene.data.title, queries: [], aiPrompt: "", year: "", caption: "" };
    chosen = { ...scene.data, seconds, visual: photoVisual(media, footage), source: "stock", note: undefined };
  }
  saveScene(deps, scene.id, { ...chosen, ai: unsent(scene.data.ai) });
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
  saveScene(deps, scene.id, { ...scene.data, visual, source: "animation", ai: unsent(scene.data.ai), note: undefined });
}
