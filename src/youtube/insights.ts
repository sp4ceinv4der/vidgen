import { and, asc, desc, eq, inArray, like, ne, notLike } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { animationInstances, renders, ytChannel, ytPackages, ytReports, ytVideos } from "../db/schema.ts";
import type { Timeline } from "../production/timeline.ts";
import type { Row } from "./google.ts";
import { ages, current, report } from "./history.ts";
import { forgetCounters } from "./live.ts";

export function sceneIntervals(timeline: Timeline, templates: string[], rows: Row[]) {
  return rows.map((row) => {
    const end = Number(row.elapsedVideoTimeRatio);
    const from = Math.max(0, end - 0.01) * timeline.totalFrames;
    const to = end * timeline.totalFrames;
    const scenes = timeline.scenes.flatMap((scene, i) =>
      scene.startFrame < to - 1e-6 && scene.startFrame + scene.frames > from + 1e-6
        ? [{ id: scene.id, template: templates[i] ?? "" }] : []);
    return { from: from / timeline.fps, to: to / timeline.fps, scenes,
      watched: row.audienceWatchRatio ?? null, relative: row.relativeRetentionPerformance ?? null };
  });
}

export function retention(db: Db, video: string, kind = "retention") {
  const upload = db.select().from(ytVideos).where(eq(ytVideos.id, video)).get();
  const film = upload?.render ? db.select().from(renders).where(eq(renders.id, upload.render)).get() : null;
  const rows = report(db, video, kind)?.rows ?? [];
  if (!film || !upload || Math.abs(film.durationSeconds - upload.seconds) > 1.5) return { rows, render: null, intervals: [] };
  const { timeline, animations } = film.config as { timeline: Timeline; animations?: string[] };
  const ids = animations ?? [];
  const names = new Map(db.select({ id: animationInstances.id, name: animationInstances.templateId })
    .from(animationInstances).where(inArray(animationInstances.id, ids)).all().map((a) => [a.id, a.name]));
  return { rows, render: film.id, intervals: sceneIntervals(timeline, ids.map((id) => names.get(id) ?? ""), rows) };
}

export function ensureFresh(db: Db) {
  const channel = current(db);
  if (channel && Date.now() - channel.verified >= 30 * 86400_000) throw new Error("Run youtube sync to revalidate access.");
}

export function reports(db: Db, video: string, kind: string) {
  ensureFresh(db);
  const allReach = !video && (kind === "reach" || kind === "reachCombined");
  return db.select().from(ytReports).where(and(allReach ? ne(ytReports.video, "") : eq(ytReports.video, video),
    kind === "csv" ? like(ytReports.kind, "csv:%") : eq(ytReports.kind, kind))).orderBy(asc(ytReports.start)).all();
}

export function forget(db: Db) {
  db.transaction((tx) => {
    tx.delete(ytReports).where(notLike(ytReports.kind, "csv:%")).run();
    tx.delete(ytVideos).run();
    tx.delete(ytChannel).run();
  });
  forgetCounters(db);
}

export function overview(db: Db, age = 7) {
  ensureFresh(db);
  if (!ages.includes(age)) throw new Error("Age must be 1, 7 or 28.");
  const channel = current(db);
  const totals = report(db, "", "total");
  const traffic = report(db, "", "recentTraffic");
  const countries = report(db, "", "recentCountries");
  const videos = db.select().from(ytVideos).orderBy(desc(ytVideos.published)).all().map((upload) => {
    const id = upload.id;
    const packages = db.select().from(ytPackages).where(eq(ytPackages.video, id)).orderBy(desc(ytPackages.observed)).all();
    const period = report(db, id, "age" + age);
    const daily = report(db, id, "daily");
    const observedLastDay = period && daily?.rows.some((r) => String(r.day) >= period.end);
    const suggestion = report(db, id, "recentSuggested") ?? report(db, id, "suggested");
    const reach = report(db, id, "reach");
    const curve = retention(db, id);
    const reviews: string[] = [];
    const views = Number(report(db, id, "total")?.rows[0]?.views ?? 0);
    const referrer = suggestion?.rows[0]?.insightTrafficSourceDetail;
    if (typeof referrer === "string" && Number(suggestion?.rows[0]?.views) >= 10) {
      reviews.push("Review the viewer question in referring video " + referrer + ". Test a complementary topic and thumbnail for that audience.");
    }
    if (!reach) reviews.push("No daily reach report yet. Check reporting jobs or import Studio impressions before testing a new package.");
    if (reach && Number(reach.rows[0]?.video_thumbnail_impressions) >= 1000) {
      reviews.push("Use the existing three title and thumbnail pairs to test different promises in Studio. Review watch time alongside CTR. Record the test dates.");
    }
    if (packages.length > 1) reviews.push("A title or image changed between observations. Check the actual switch time and compare traffic sources before attributing results to packaging.");
    if (views < 100) {
      reviews.push("Small sample. Collect more views before drawing retention conclusions.");
    } else {
      const low = curve.intervals.find((i) => i.relative != null && Number(i.relative) < 0.25);
      if (low) reviews.push("Review " + low.scenes.map((s) => s.id).join(", ") + " around " + Math.round(low.from) +
        "s. Relative retention is low here. Check the transition, repetition and how quickly the narration delivers on the title.");
      else if (!curve.render && curve.rows.length) reviews.push("Link the uploaded render to inspect retention against scenes.");
    }
    return {
      ...upload, render: curve.render, title: packages[0]?.title ?? id,
      format: String(report(db, id, "format")?.rows[0]?.creatorContentType ?? "—"),
      period: period ? { start: period.start, end: period.end, stats: period.rows[0] ?? null, provisional: !observedLastDay } : null,
      reach: reach ? { date: reach.start, stats: reach.rows[0] ?? null } : null,
      suggested: suggestion ? { start: suggestion.start, end: suggestion.end, rows: suggestion.rows } : null,
      reviews, intervals: curve.intervals, packages,
    };
  });
  return { channel, age, videos, traffic, countries, totals: totals ? { start: totals.start, end: totals.end, stats: totals.rows[0] ?? null } : null };
}
