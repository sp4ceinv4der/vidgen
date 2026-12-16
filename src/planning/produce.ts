// The planned scenes as a production script, and the start of their production.
import { eq } from "drizzle-orm";
import { projects, researchSources } from "../db/schema.ts";
import { PRODUCTION_TYPES, startProduction, type OutputSettings } from "../production/pipeline.ts";
import { scriptSchema, type Script } from "../production/script.ts";
import { STAND_IN_TAG } from "../production/quality.ts";
import { WORD_CARDS } from "./model.ts";
import { chaptersOf, checkResults } from "../scriptwriting/factcheck.ts";
import { versionsOf } from "../scriptwriting/editing.ts";
import { listCast } from "../media/cast.ts";
import { listMedia } from "../media/library.ts";
import type { Fact } from "../scriptwriting/model.ts";
import { getProject } from "../services/projects.ts";
import { castScenes } from "./cast.ts";
import { addCutouts } from "./cutouts.ts";
import { dress, linkMaps, varyMaps } from "./dress.ts";
import { latestPlan, type PlanningDeps } from "./engine.ts";
import type { SceneData } from "./model.ts";

/**
 * Neighbouring scenes showing the very same text card (a long footage scene split in two, with
 * no footage found) become one, so the card does not appear twice.
 */
export function joinRepeats<T extends { data: SceneData }>(scenes: T[]): T[] {
  const joined: T[] = [];
  for (const scene of scenes) {
    const data: SceneData =
      scene.data.visual.template === "kinetic"
        ? { ...scene.data, visual: { ...scene.data.visual, motif: "none" } }
        : scene.data;
    const last = joined.at(-1);
    const same =
      last &&
      data.visual.template === "kinetic" &&
      last.data.chapter === data.chapter &&
      JSON.stringify(last.data.visual) === JSON.stringify(data.visual);
    if (!same) {
      joined.push({ ...scene, data });
      continue;
    }
    const spoken = last.data.spoken || data.spoken;
    joined[joined.length - 1] = {
      ...last,
      data: {
        ...last.data,
        sentences: [...last.data.sentences, ...data.sentences],
        ...(spoken && { spoken: [...(last.data.spoken ?? last.data.sentences), ...(data.spoken ?? data.sentences)] }),
      },
    };
  }
  return joined;
}

/** The card the video ends on, held in silence (and over the music) for a few seconds. */
const closing = (title: string, chapter: string, listed: boolean) => ({
  id: "closing",
  title: "Closing card",
  chapter,
  narration: [],
  leadSeconds: 5,
  transition: "dip" as const,
  visual: { template: "outro" as const, kicker: "The end", title, ...(listed && { note: "Sources are listed in the description" }) },
});

/** Only the latest version, approved, with scenes planned from it, can be produced. */
export function plannedScript(deps: PlanningDeps, projectId: string, music?: string): Script {
  const { db } = deps.llm;
  const project = getProject(db, projectId);
  const version = versionsOf(db, projectId)[0];
  if (!version || version.status !== "approved") throw new Error("Approve the latest script version first");
  const plan = latestPlan(deps, projectId);
  if (!plan || plan.versionId !== version.id) throw new Error("The script changed after its scenes were planned. Plan them again.");
  if (plan.job.status !== "succeeded") throw new Error("Scene planning has not finished");

  const chapters = chaptersOf(deps, version.id);
  const cited = new Set(chapters.flatMap((c) => (c.facts as Fact[]).map((f) => f.source)));
  const sources = db
    .select()
    .from(researchSources)
    .where(eq(researchSources.runId, version.runId ?? ""))
    .all()
    .filter((s) => cited.has(s.ref))
    .map((s) => ({ title: `${s.publisher}: ${s.title}`, url: s.url, accessedOn: new Date(s.retrievedAt).toISOString().slice(0, 10) }));

  // A script that was written or imported without research has no sources to list: say so, so it
  // is read before publishing, rather than refusing to produce it.
  const unverified = [...(sources.length === 0 ? ["No sources were retrieved for this script: check its facts before publishing."] : []), ...checkResults(deps, projectId, version.id).flatMap((issues, i) =>
    issues === null
      ? [`${chapters[i]!.title}: not fact-checked.`]
      : issues.map((x) => `${chapters[i]!.title}: "${x.sentence}" (${x.verdict.replace("_", " ")}) ${x.explanation}`),
  )];

  const scenes = joinRepeats(plan.scenes);
  return scriptSchema.parse({
    slug: project.slug ?? `doc-${project.id}`,
    title: version.title,
    topic: project.topic,
    summary: version.summary,
    ...(music && { music: { source: music } }),
    voice: plan.voice,
    sources,
    unverified,
    // Drawn figures in cut-out scenes are played by library cut-outs the owner has cast.
    scenes: castScenes(varyMaps(linkMaps(dress([...scenes.map((scene, i) => ({
      id: scene.key,
      title: scene.data.title,
      chapter: scene.data.chapter,
      // A footage scene still showing an animation has only its stand-in card.
      // A picture put in by hand is no stand-in; only words on a card are.
      tags: scene.data.footage && scene.data.source === "animation" && WORD_CARDS.includes(scene.data.visual.template) ? [STAND_IN_TAG] : [],
      narration: scene.data.sentences,
      spoken: scene.data.spoken,
      visual: scene.data.overlay && scene.data.visual.template === "clip" ? { ...scene.data.visual, overlay: scene.data.overlay } : scene.data.visual,
      transition: scene.data.transition,
      ...(i === 0 && { leadSeconds: 2 }),
    })), closing(version.title, scenes.at(-1)!.data.chapter, sources.length > 0)], version.title, listMedia(db)))), listCast(db)),
  });
}

/** What is being prepared before a video is queued, for the page to show. */
const preparing = new Map<string, { done: number; total: number }>();
export const preparation = (projectId: string) => preparing.get(projectId);

export async function produce(deps: PlanningDeps, projectId: string, output: OutputSettings, music?: string) {
  const { db } = deps.llm;
  const busy = () => deps.production.queue.pending(PRODUCTION_TYPES, projectId) > 0;
  if (busy()) throw new Error("This documentary is already being produced");
  let script;
  try {
    script = await addCutouts(
      { db, dataDir: deps.production.dataDir, cutter: deps.cutter, log: deps.production.log, progress: (done, total) => preparing.set(projectId, { done, total }) },
      plannedScript(deps, projectId, music),
    );
  } finally {
    preparing.delete(projectId);
  }
  if (busy()) throw new Error("This documentary is already being produced");
  // Production finds its project by the script's name.
  db.update(projects).set({ slug: script.slug }).where(eq(projects.id, projectId)).run();
  return startProduction(deps.production, script, output);
}
