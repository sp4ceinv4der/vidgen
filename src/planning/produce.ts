// The planned scenes as a production script, and the start of their production.
import { eq } from "drizzle-orm";
import { projects, researchSources } from "../db/schema.ts";
import { PRODUCTION_TYPES, startProduction, type OutputSettings } from "../production/pipeline.ts";
import { scriptSchema, type Script } from "../production/script.ts";
import { STAND_IN_TAG } from "../production/quality.ts";
import { chaptersOf, checkResults } from "../scriptwriting/factcheck.ts";
import { versionsOf } from "../scriptwriting/editing.ts";
import type { Fact } from "../scriptwriting/model.ts";
import { getProject } from "../services/projects.ts";
import { latestPlan, type PlanningDeps } from "./engine.ts";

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

  const unverified = checkResults(deps, projectId, version.id).flatMap((issues, i) =>
    issues === null
      ? [`${chapters[i]!.title}: not fact-checked.`]
      : issues.map((x) => `${chapters[i]!.title}: "${x.sentence}" (${x.verdict.replace("_", " ")}) ${x.explanation}`),
  );

  return scriptSchema.parse({
    slug: project.slug ?? `doc-${project.id}`,
    title: version.title,
    topic: project.topic,
    summary: version.summary,
    ...(music && { music: { source: music } }),
    voice: plan.voice,
    sources,
    unverified,
    scenes: plan.scenes.map((scene, i) => ({
      id: scene.key,
      title: scene.data.title,
      chapter: scene.data.chapter,
      // A footage scene still showing an animation has only its stand-in card.
      tags: scene.data.footage && scene.data.source === "animation" ? [STAND_IN_TAG] : [],
      narration: scene.data.sentences,
      spoken: scene.data.spoken,
      visual: scene.data.visual,
      transition: scene.data.transition,
      ...(i === 0 && { leadSeconds: 2 }),
    })),
  });
}

export function produce(deps: PlanningDeps, projectId: string, output: OutputSettings, music?: string) {
  const { db } = deps.llm;
  if (deps.production.queue.pending(PRODUCTION_TYPES, projectId) > 0) {
    throw new Error("This documentary is already being produced");
  }
  const script = plannedScript(deps, projectId, music);
  // Production finds its project by the script's name.
  db.update(projects).set({ slug: script.slug }).where(eq(projects.id, projectId)).run();
  return startProduction(deps.production, script, output);
}
