import { asc, count, desc, eq, gt, max } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { jobEvents, jobs, projects, renders, scenePlans, scenes, scriptVersions } from "../db/schema.ts";
import type { Job } from "../jobs/queue.ts";
import { PRODUCTION_JOB, PRODUCTION_TYPES } from "../production/pipeline.ts";
import { PLAN_TYPES } from "../planning/engine.ts";
import { SCRIPT_JOB } from "../scriptwriting/engine.ts";
import type { JobUpdate, ProjectState, ProjectSummary } from "./contract.ts";

const projectOf = (payload: unknown) => (payload as { projectId?: string } | null)?.projectId ?? null;

/**
 * A production counts as running only while a worker holds it, so an interrupted run reads as
 * unfinished. Scripts are written by the interface itself, so a queued one is being written.
 */
function projectState(own: Job[], hasVideo: boolean, hasWords: boolean, now: number): ProjectState {
  const latestOf = (...types: string[]) => own.filter((j) => types.includes(j.type)).sort((a, b) => b.createdAt - a.createdAt)[0];
  if (own.some((j) => PRODUCTION_TYPES.includes(j.type) && j.status === "running" && (j.leaseExpiresAt ?? 0) > now)) {
    return "producing";
  }
  const script = latestOf(SCRIPT_JOB);
  if (script?.status === "queued" || script?.status === "running") return "writing";
  const planning = latestOf(...PLAN_TYPES);
  if (planning?.status === "queued" || planning?.status === "running") return "planning";
  const production = latestOf(PRODUCTION_JOB);
  if (production?.status === "failed") return "failed";
  if (production?.status === "cancelled") return "cancelled";
  if (production?.status === "queued" || production?.status === "running") return "unfinished";
  if (hasVideo) return "ready";
  if (script?.status === "failed") return "script_failed";
  if (planning?.status === "succeeded") return "scenes_ready";
  if (hasWords) return "script_ready";
  return script?.status === "cancelled" ? "cancelled" : "not_started";
}

export function projectSummaries(db: Db, now = Date.now()): ProjectSummary[] {
  const byProject = new Map<string, Job[]>();
  for (const job of db.select().from(jobs).all()) {
    const id = projectOf(job.payload);
    if (id) byProject.set(id, [...(byProject.get(id) ?? []), job]);
  }
  const sceneCounts = new Map(
    db.select({ id: scenes.projectId, n: count() }).from(scenes).groupBy(scenes.projectId).all().map((r) => [r.id, r.n]),
  );

  // Ascending, so the latest version of each project is the one kept.
  const words = new Map(
    db.select().from(scriptVersions).orderBy(asc(scriptVersions.version)).all().map((v) => [v.projectId, v.wordCount]),
  );

  return db
    .select()
    .from(projects)
    .all()
    .map((project) => {
      const own = byProject.get(project.id) ?? [];
      const video = db
        .select()
        .from(renders)
        .where(eq(renders.projectId, project.id))
        .orderBy(desc(renders.createdAt))
        .limit(1)
        .get();
      return {
        id: project.id,
        title: project.title,
        topic: project.topic,
        state: projectState(own, video !== undefined, words.has(project.id), now),
        hasScript: own.some((j) => j.type === SCRIPT_JOB) || words.has(project.id),
        wordCount: words.get(project.id) ?? null,
        sceneCount: sceneCounts.get(project.id) ?? 0,
        durationSeconds: video?.durationSeconds ?? null,
        createdAt: project.createdAt,
        updatedAt: Math.max(project.createdAt, video?.createdAt ?? 0, ...own.map((j) => j.updatedAt)),
      };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function lastEventId(db: Db): number {
  return db.select({ id: max(jobEvents.id) }).from(jobEvents).get()?.id ?? 0;
}

/** Events after `after`, oldest first. Reading the table also sees work done by the command line. */
export function jobUpdatesAfter(db: Db, after: number, limit = 200): JobUpdate[] {
  return db
    .select({ event: jobEvents, jobType: jobs.type, payload: jobs.payload })
    .from(jobEvents)
    .innerJoin(jobs, eq(jobs.id, jobEvents.jobId))
    .where(gt(jobEvents.id, after))
    .orderBy(asc(jobEvents.id))
    .limit(limit)
    .all()
    .map(({ event, jobType, payload }) => ({ ...event, jobType, projectId: projectOf(payload) }));
}
