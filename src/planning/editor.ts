// The video editor: each scene of the video being made, as soon as it exists, and the owner's
// changes to it. A change is made to the plan like any other (the Scenes tools); the editor sees
// that the plan now differs from the video, renders just those scenes' animations, and only
// when asked rebuilds the video file, which then reuses every clip that did not change.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { renders } from "../db/schema.ts";
import { findReusable } from "../library/animations.ts";
import { listMedia, mediaReference, type Media } from "../media/library.ts";
import { projectRelativePath, toAbsolute } from "../paths.ts";
import {
  COMPOSE_JOB,
  NARRATION_JOB,
  PRODUCTION_JOB,
  PRODUCTION_TYPES,
  productionStatus,
  queueSceneRenders,
  renderJobOf,
  SEGMENT_JOB,
  sceneProgress,
  type OutputSettings,
} from "../production/pipeline.ts";
import type { Script } from "../production/script.ts";
import { addCutouts, CUTOUT_PREFIX } from "./cutouts.ts";
import type { PlanningDeps } from "./engine.ts";
import { TRANSITION_SECONDS } from "../production/timeline.ts";
import { plannedScript, produce } from "./produce.ts";

/** Steps that make the video file; scene renders are not among them. */
const VIDEO_STEPS = [PRODUCTION_JOB, NARRATION_JOB, SEGMENT_JOB, COMPOSE_JOB];

export type EditState = "changed" | "queued" | "rendering" | "ready" | "failed";
/** "outdated": the video shows this scene, drawn with an earlier version of its template. */
export type SceneState = "waiting" | "narrated" | "rendering" | "ready" | "outdated" | "failed";

export interface EditorScene {
  key: string;
  chapter: string;
  title: string;
  sentences: string[];
  template: string;
  seconds: number | null;
  narrationOffset: number | null;
  narrationFile: string | null;
  /** This scene's clip in the video. */
  state: SceneState;
  clipFile: string | null;
  error: string | null;
  /** The owner's change to it, not yet in the video. */
  edit: { state: EditState; clipFile: string | null; error: string | null } | null;
}

export interface EditorData {
  /** "none" until a production has been started. */
  status: "none" | "ok";
  error: string | null;
  /** Why changes cannot be detected, such as a script edited after its scenes were planned. */
  planError: string | null;
  /** The video file is being made (narration, joining); scenes cannot be edited meanwhile. */
  building: boolean;
  output: OutputSettings | null;
  videoFile: string | null;
  scenes: EditorScene[];
  /** How long a scene's end overlaps the next scene's start in the video. */
  transitionSeconds: number;
}

/** The clip each scene had in the latest finished video, which may be drawn with an older template. */
function clipsInVideo(deps: PlanningDeps, projectId: string): Map<string, string> {
  const latest = deps.production.db
    .select()
    .from(renders)
    .where(eq(renders.projectId, projectId))
    .all()
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  const config = latest?.config as { timeline?: { scenes: { id: string }[] }; clips?: string[] } | undefined;
  return new Map(
    (config?.timeline?.scenes ?? []).flatMap((scene, i) => {
      const file = config?.clips?.[i];
      return file && existsSync(toAbsolute(deps.production.dataDir, file)) ? [[scene.id, file] as const] : [];
    }),
  );
}

function workingCut(deps: PlanningDeps, projectId: string) {
  const job = deps.production.queue
    .list()
    .filter((j) => j.type === PRODUCTION_JOB && (j.payload as { projectId?: string }).projectId === projectId)
    .at(-1);
  return job && (job.payload as { script: Script; output: OutputSettings });
}

/** What a scene shows, without what differs only by how it was made: credits, labels and
    whether a photograph is cut out. */
function signatures(items: Media[]): (visual: unknown) => string {
  const byReference = new Map(items.map((m) => [mediaReference(m), m]));
  const wholes = new Map(items.filter((m) => !m.description.startsWith(CUTOUT_PREFIX)).map((m) => [m.description, mediaReference(m)]));
  const original = (file: string) => {
    const item = byReference.get(file);
    return item?.description.startsWith(CUTOUT_PREFIX) ? (wholes.get(item.description.slice(CUTOUT_PREFIX.length)) ?? file) : file;
  };
  const walk = (value: unknown, key = ""): unknown => {
    if (Array.isArray(value)) return value.map((v) => walk(v));
    if (typeof value !== "object" || value === null) return value;
    const object = value as Record<string, unknown>;
    if (key === "picture" && typeof object.file === "string") return { file: original(object.file) };
    return Object.fromEntries(Object.entries(object).filter(([k]) => k !== "credit" && k !== "label").map(([k, v]) => [k, walk(v, k)]));
  };
  return (visual) => JSON.stringify(walk(visual));
}

type Records = Record<string, { sig: string; hash: string }>;
const recordsFile = (deps: PlanningDeps, projectId: string) =>
  toAbsolute(deps.production.dataDir, projectRelativePath(projectId, "reports", "editor.json"));
const readRecords = (deps: PlanningDeps, projectId: string): Records =>
  existsSync(recordsFile(deps, projectId)) ? (JSON.parse(readFileSync(recordsFile(deps, projectId), "utf8")) as Records) : {};

function planned(deps: PlanningDeps, projectId: string, cut: { script: Script }): { script?: Script; error: string | null } {
  try {
    return { script: plannedScript(deps, projectId, cut.script.music?.source), error: null };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export function editorState(deps: PlanningDeps, projectId: string): EditorData {
  const { production } = deps;
  const cut = workingCut(deps, projectId);
  const empty = { building: false, output: null, videoFile: null, scenes: [], planError: null, error: null, transitionSeconds: TRANSITION_SECONDS };
  if (!cut) return { status: "none", ...empty };

  const building = production.queue.pending(VIDEO_STEPS, projectId) > 0;
  let progress;
  try {
    progress = sceneProgress(production, projectId, cut.script, cut.output);
  } catch (error) {
    return { status: "ok", ...empty, building, output: cut.output, error: (error as Error).message };
  }
  const shown = signatures(listMedia(deps.llm.db));
  const plan = planned(deps, projectId, cut);
  const records = readRecords(deps, projectId);
  const inVideo = clipsInVideo(deps, projectId);
  const live = (status?: string) => status === "queued" || status === "running";

  const scenes = cut.script.scenes.map((scene, i): EditorScene => {
    const p = progress[i]!;
    const job = p.hash ? renderJobOf(production, projectId, p.hash) : undefined;
    const earlier = inVideo.get(scene.id) ?? null;
    const state: SceneState = p.clipFile
      ? "ready"
      : job?.status === "failed"
        ? "failed"
        : live(job?.status)
          ? "rendering"
          : earlier
            ? "outdated"
            : p.narrated
              ? "narrated"
              : "waiting";

    const next = plan.script?.scenes.find((s) => s.id === scene.id);
    const changed = next && shown(next.visual) !== shown(scene.visual);
    let edit: EditorScene["edit"] = null;
    if (next && changed) {
      const record = records[scene.id];
      if (!record || record.sig !== shown(next.visual)) {
        edit = { state: "changed", clipFile: null, error: null };
      } else {
        const editJob = renderJobOf(production, projectId, record.hash);
        const clip = findReusable(production, record.hash)?.asset.relativePath ?? null;
        edit = {
          state: clip ? "ready" : editJob?.status === "failed" ? "failed" : live(editJob?.status) ? "rendering" : "queued",
          clipFile: clip,
          error: editJob?.status === "failed" ? editJob.lastError : null,
        };
      }
    }
    return {
      key: scene.id,
      chapter: scene.chapter ?? "",
      title: scene.title,
      sentences: scene.narration,
      template: scene.visual.template,
      seconds: p.seconds,
      narrationOffset: p.narrationOffset,
      narrationFile: p.narrationFile,
      state,
      // Until it is drawn again, the scene is shown as the video has it.
      clipFile: p.clipFile ?? earlier,
      error: state === "failed" ? (job?.lastError ?? null) : null,
      edit,
    };
  });

  const video = (() => {
    try {
      return productionStatus(production, cut.script, cut.output)?.video ?? null;
    } catch {
      return null;
    }
  })();
  return { status: "ok", building, output: cut.output, videoFile: video, scenes, planError: plan.error, error: null, transitionSeconds: TRANSITION_SECONDS };
}

/**
 * Renders the animations of the changed scenes, and of scenes the video shows drawn with an
 * earlier template (or only those named). Free and local.
 */
export async function renderChanged(deps: PlanningDeps, projectId: string, keys?: string[]): Promise<number> {
  const cut = workingCut(deps, projectId);
  if (!cut) throw new Error("Produce the video first");
  if (deps.production.queue.pending(VIDEO_STEPS, projectId) > 0) {
    throw new Error("The video is being produced. Wait until it has finished.");
  }
  const { db } = deps.llm;
  const shown = signatures(listMedia(db));
  const wanted = (id: string) => !keys || keys.includes(id);
  const plan = plannedScript(deps, projectId, cut.script.music?.source);
  const changed = plan.scenes
    .filter((s) => {
      const before = cut.script.scenes.find((c) => c.id === s.id);
      return before && shown(s.visual) !== shown(before.visual);
    })
    .map((s) => s.id)
    .filter(wanted);
  // Scenes whose clip is missing for the script as it is, such as after a template changed.
  const undrawn = sceneProgress(deps.production, projectId, cut.script, cut.output)
    .filter((p) => p.narrated && p.hash && !p.clipFile)
    .map((p) => p.id)
    .filter((id) => wanted(id) && !changed.includes(id));
  if (!changed.length && !undrawn.length) throw new Error("Nothing needs to be drawn in those scenes");

  // The video's scenes, with the changed ones as planned and with the cut-outs a rebuild will use,
  // so the clips rendered now are the ones it finds.
  const withChanges = await addCutouts(
    { db, dataDir: deps.production.dataDir, cutter: deps.cutter, log: deps.production.log },
    { ...cut.script, scenes: cut.script.scenes.map((s) => (changed.includes(s.id) ? plan.scenes.find((p) => p.id === s.id)! : s)) },
  );
  const results = await queueSceneRenders(deps.production, projectId, withChanges, cut.output, new Set([...changed, ...undrawn]));
  const records = readRecords(deps, projectId);
  for (const { id, hash } of results.filter((r) => changed.includes(r.id))) {
    records[id] = { sig: shown(plan.scenes.find((s) => s.id === id)!.visual), hash };
  }
  mkdirSync(path.dirname(recordsFile(deps, projectId)), { recursive: true });
  writeFileSync(recordsFile(deps, projectId), JSON.stringify(records, null, 2));
  const queued = results.filter((r) => r.queued).length;
  if (!queued) throw new Error("These scenes are already drawn. Make the video file again to put them in the video.");
  return queued;
}

/** Makes the video file from the plan as it is now. Clips and chunks that did not change are reused. */
export async function rebuildVideo(deps: PlanningDeps, projectId: string) {
  const cut = workingCut(deps, projectId);
  if (!cut) throw new Error("Produce the video first");
  if (deps.production.queue.pending(PRODUCTION_TYPES, projectId) > 0) {
    throw new Error("Scenes are still being rendered or the video is being made. Wait until that has finished.");
  }
  return produce(deps, projectId, cut.output, cut.script.music?.source);
}
