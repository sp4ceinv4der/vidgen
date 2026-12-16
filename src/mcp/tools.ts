// Read-only tools for an AI assistant. Each returns a small JSON object: counts, short rows and
// pointers to a narrower call, never whole tables. No tool writes, spends money, calls a model or
// contacts Google: they read what the studio and `youtube sync` already saved.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import {
  aiCalls, animationUsages, generations, jobs, projects, renders, scriptChapters, scriptVersions, ytPackages, ytReports, ytVideos,
} from "../db/schema.ts";
import { listAnimations } from "../library/animations.ts";
import { documentaryCost } from "../planning/cost.ts";
import { latestPlan, type PlanningDeps } from "../planning/engine.ts";
import { getBudgetSettings, getVideoSettings, monthlySpend } from "../pricing/budget.ts";
import { PRODUCTION_JOB } from "../production/pipeline.ts";
import type { Finding } from "../production/quality.ts";
import { projectSummaries } from "../server/queries.ts";
import { WORDS_PER_MINUTE } from "../scriptwriting/model.ts";
import { ages, current, report } from "../youtube/history.ts";
import { retention } from "../youtube/insights.ts";
import { channelCounters, COUNTER_NOTE, liveState, videoCounters } from "../youtube/live.ts";
import { reachAvailability, reachBreakdown, reachHistory, retentionAvailability } from "../youtube/status.ts";
import { FileAccessError, readProjectFile, searchCodebase } from "./files.ts";
import { redact } from "./settings.ts";
import { AGENT_TOOLS } from "./agent-tools.ts";
import { ToolInputError, type Tool, type ToolContext } from "./types.ts";

const exec = promisify(execFile);

export { ToolInputError, type Tool, type ToolContext } from "./types.ts";

const usd = (micros: number) => Math.round(micros / 10_000) / 100;
const round = (n: number, places = 1) => Math.round(n * 10 ** places) / 10 ** places;
const num = (value: unknown) => (value == null || value === "" ? null : Number(value));

function findProject(db: Db, ref: string) {
  const all = db.select().from(projects).all();
  const wanted = ref.trim().toLowerCase();
  const exact = all.find((p) => p.id === ref || p.slug === ref);
  if (exact) return exact;
  const matches = all.filter((p) => p.title.toLowerCase().includes(wanted) || p.id.startsWith(ref));
  if (matches.length === 1) return matches[0]!;
  const options = (matches.length ? matches : all).map((p) => `${p.id.slice(0, 8)} ${p.title}`).join("; ");
  throw new ToolInputError(matches.length ? `Several documentaries match: ${options}` : `Unknown documentary. Known: ${options}`);
}

const projectArg = z.string().min(1).max(120).describe("Documentary id (or its first 8 characters) or a unique part of its title.");
const videoArg = z.string().regex(/^[\w-]{11}$/, "A YouTube video id has 11 characters.").describe("YouTube video id.");

function stale(db: Db) {
  const channel = current(db);
  if (!channel) return { connected: false as const };
  const fetched = db.select({ at: sql<number>`max(${ytReports.fetched})` }).from(ytReports).get()?.at ?? null;
  return { connected: true as const, channel: channel.title, lastSyncedAt: fetched ? new Date(fetched).toISOString() : null,
    syncAgeDays: fetched ? round((Date.now() - fetched) / 86_400_000) : null, accessExpired: Date.now() - channel.verified >= 30 * 86_400_000 };
}

function needChannel(db: Db) {
  const state = stale(db);
  if (!state.connected) throw new ToolInputError("No YouTube channel is connected. The owner must run: npm run cli -- youtube auth, then youtube sync.");
  return state;
}

function videoRef(db: Db, id: string) {
  const upload = db.select().from(ytVideos).where(eq(ytVideos.id, id)).get();
  if (!upload) {
    const known = db.select({ id: ytVideos.id }).from(ytVideos).all().map((v) => v.id);
    throw new ToolInputError(`Unknown video. Synced videos: ${known.join(", ") || "none"}`);
  }
  const title = db.select().from(ytPackages).where(eq(ytPackages.video, id)).orderBy(desc(ytPackages.observed)).get()?.title ?? id;
  return { upload, title };
}

/** Rows of a report kind for a video, joined across its yearly chunks. */
function rowsOf(db: Db, video: string, kind: string) {
  return db.select().from(ytReports).where(sql`${ytReports.video} = ${video} and ${ytReports.kind} = ${kind}`).orderBy(asc(ytReports.start)).all().flatMap((r) => r.rows);
}

function sumBy(rows: Record<string, string | number | null>[], key: string, metric = "views", limit = 5) {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(String(row[key]), (totals.get(String(row[key])) ?? 0) + Number(row[metric] ?? 0));
  return [...totals].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([name, value]) => ({ name, [metric]: value }));
}

/** The exact period a saved Analytics/Reporting report covers and when we downloaded it. */
const periodOf = (saved: { start: string; end: string; fetched: number } | undefined) =>
  saved ? { from: saved.start, to: saved.end, retrievedAt: new Date(saved.fetched).toISOString() } : null;

const FRESHNESS = "Two kinds of numbers, never to be added or compared directly: `current` (Data API counters, minutes old, lifetime to retrievedAt) and everything else (Analytics/Reporting reports, delayed by days, each for the stated period).";

const stats = (row: Record<string, string | number | null> | undefined) => row && {
  views: num(row.views), watchMinutes: num(row.estimatedMinutesWatched), avgViewSeconds: num(row.averageViewDuration),
  avgViewPercent: num(row.averageViewPercentage), subsGained: num(row.subscribersGained), subsLost: num(row.subscribersLost),
};

/** The 14 original read-only tools. */
const READ_TOOLS: Tool[] = [
  {
    name: "get_project_overview", group: "studio", title: "Project overview",
    description: "Start here. Lists every documentary with its stage, scene count, script words and video length, plus the month's spend against the budget and whether a YouTube channel is synced. Pass a project for one documentary's script, plan and render status.",
    input: { project: projectArg.optional() },
    run({ db, planning }, { project }: { project?: string }) {
      const summaries = projectSummaries(db);
      const budget = getBudgetSettings(db);
      const header = {
        monthSpendUsd: usd(monthlySpend(db, Date.now(), false)), monthLimitUsd: budget.monthlyLimitUsd,
        youtube: stale(db),
      };
      if (!project) {
        return { ...header, count: summaries.length, projects: summaries.sort((a, b) => b.updatedAt - a.updatedAt).map((p) => ({
          id: p.id, title: p.title, state: p.state, scenes: p.sceneCount, words: p.wordCount,
          videoMinutes: p.durationSeconds ? round(p.durationSeconds / 60) : null, updated: new Date(p.updatedAt).toISOString().slice(0, 10) })) };
      }
      const found = findProject(db, project);
      const summary = summaries.find((s) => s.id === found.id)!;
      const version = db.select().from(scriptVersions).where(eq(scriptVersions.projectId, found.id)).orderBy(desc(scriptVersions.version)).get();
      const plan = latestPlan(planning, found.id);
      const production = db.select({ jobId: jobs.id, status: jobs.status }).from(jobs)
        .where(and(eq(jobs.type, PRODUCTION_JOB), sql`json_extract(${jobs.payload}, '$.projectId') = ${found.id}`))
        .orderBy(desc(jobs.updatedAt)).get();
      const render = db.select().from(renders).where(eq(renders.projectId, found.id)).orderBy(desc(renders.createdAt)).get();
      return {
        ...header, id: found.id, title: found.title, topic: found.topic, state: summary.state,
        script: version ? { version: version.version, status: version.status, words: version.wordCount, minutes: round(version.wordCount / WORDS_PER_MINUTE), model: version.model } : null,
        production: production ?? null,
        plan: plan ? { jobId: plan.jobId, scenes: plan.scenes.length, status: plan.job.status, stale: plan.versionId !== version?.id } : null,
        render: render ? { id: render.id, seconds: round(render.durationSeconds), size: `${render.width}x${render.height}@${render.fps}`, at: new Date(render.createdAt).toISOString() } : null,
        nextTools: ["get_video_script", "get_scene_timeline", "get_production_costs", "get_video_quality_report"],
      };
    },
  },
  {
    name: "get_channel_analytics", group: "youtube", title: "Channel analytics",
    description: "Channel totals, the last N days of views, traffic sources, viewer countries and one line per synced video. `current` holds live Data API counters (subscribers, views, likes, comments, minutes old, with retrievedAt); everything else is from saved Analytics reports with their date range and download time (delayed by days). Small channels may have gaps from YouTube's privacy thresholds.",
    input: { days: z.number().int().min(1).max(365).default(28).describe("Days of daily trend to sum.") },
    run({ db }, { days = 28 }: { days?: number }) {
      const state = needChannel(db);
      const total = report(db, "", "total");
      const daily = rowsOf(db, "", "daily").sort((a, b) => String(a.day).localeCompare(String(b.day)));
      const recent = daily.slice(-days);
      const sum = (key: string) => recent.reduce((n, r) => n + Number(r[key] ?? 0), 0);
      const videos = db.select().from(ytVideos).orderBy(desc(ytVideos.published)).all().map((v) => ({
        id: v.id, title: videoRef(db, v.id).title, published: v.published.slice(0, 10), minutes: round(v.seconds / 60),
        views: num(report(db, v.id, "total")?.rows[0]?.views), viewsSource: "analytics report, see lifetime period",
        current: videoCounters(db, v.id),
      }));
      return {
        ...state, freshness: FRESHNESS, current: channelCounters(db), currentNote: COUNTER_NOTE, liveSync: liveState(db),
        reach: reachAvailability(db, ""), lifetime: total ? { ...periodOf(total), ...stats(total.rows[0]) } : null,
        recent: { days: recent.length, through: recent.at(-1)?.day ?? null, views: sum("views"), watchMinutes: sum("estimatedMinutesWatched"), subsNet: sum("subscribersGained") - sum("subscribersLost") },
        trafficSources: (report(db, "", "recentTraffic")?.rows ?? []).slice(0, 6).map((r) => ({ source: r.insightTrafficSourceType, views: num(r.views) })),
        countries: (report(db, "", "recentCountries")?.rows ?? []).slice(0, 5).map((r) => ({ country: r.country, views: num(r.views) })),
        videos,
      };
    },
  },
  {
    name: "get_video_analytics", group: "youtube", title: "Video analytics",
    description: "One uploaded video: `current` live counters (views, likes, comments; null = not supplied by YouTube) with retrievedAt, then delayed report data with its periods: totals, performance in its first 1, 7 and 28 full days, daily reach and click-through if available, traffic sources, top countries, referring videos, title/thumbnail changes seen, and the studio render it is linked to.",
    input: { video: videoArg },
    run({ db }, { video }: { video: string }) {
      const state = needChannel(db);
      const { upload, title } = videoRef(db, video);
      const availability = reachAvailability(db, video);
      const packages = db.select().from(ytPackages).where(eq(ytPackages.video, video)).orderBy(desc(ytPackages.observed)).all();
      return {
        syncAgeDays: state.syncAgeDays, freshness: FRESHNESS, current: videoCounters(db, video), currentNote: COUNTER_NOTE,
        historicalPeriods: { total: periodOf(report(db, video, "total")), ...Object.fromEntries(ages.map((a) => [`day${a}`, periodOf(report(db, video, "age" + a))])) },
        id: video, title, published: upload.published.slice(0, 10), minutes: round(upload.seconds / 60), linkedRender: upload.render,
        total: stats(report(db, video, "total")?.rows[0]) ?? null,
        firstDays: Object.fromEntries(ages.map((a) => [`day${a}`, stats(report(db, video, "age" + a)?.rows[0]) ?? null])),
        reach: { ...availability, daily: reachHistory(db, video), breakdown: reachBreakdown(db, video) },
        trafficSources: sumBy(rowsOf(db, video, "traffic"), "insightTrafficSourceType"),
        countries: sumBy(rowsOf(db, video, "geography"), "country"),
        referringVideos: sumBy(rowsOf(db, video, "suggested"), "insightTrafficSourceDetail", "views", 5),
        packages: packages.map((p) => ({ title: p.title, seenAt: new Date(p.observed).toISOString().slice(0, 10) })),
        notes: [report(db, video, "total") ? null : "No totals saved for this video."].filter(Boolean),
      };
    },
  },
  {
    name: "compare_videos", group: "youtube", title: "Compare videos",
    description: "Side-by-side metrics for 2 to 5 videos: live `current` counters, plus report-based lifetime and over the first 7 full days (the fair basis when ages differ), with each video's difference from the first.",
    input: { videos: z.array(videoArg).min(2).max(5) },
    run({ db }, { videos }: { videos: string[] }) {
      needChannel(db);
      const rows = videos.map((id) => {
        const { upload, title } = videoRef(db, id);
        const life = stats(report(db, id, "total")?.rows[0]);
        const week = stats(report(db, id, "age7")?.rows[0]);
        return { id, title, published: upload.published.slice(0, 10), minutes: round(upload.seconds / 60), current: videoCounters(db, id), lifetime: life ?? null, lifetimePeriod: periodOf(report(db, id, "total")), first7Days: week ?? null, first7DaysPeriod: periodOf(report(db, id, "age7")) };
      });
      const base = rows[0]!;
      const diff = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null ? null : round(a - b, 2));
      return {
        basis: FRESHNESS + " first7Days covers days 1–7 after publication (Pacific dates, publication day excluded); a null means that age has not been reached or has no data.",
        videos: rows.map((r, i) => ({ ...r, vsFirst: i === 0 ? null : {
          lifetimeViews: diff(r.lifetime?.views, base.lifetime?.views), first7Views: diff(r.first7Days?.views, base.first7Days?.views),
          first7AvgViewPercent: diff(r.first7Days?.avgViewPercent, base.first7Days?.avgViewPercent) } })),
      };
    },
  },
  {
    name: "get_audience_retention", group: "youtube", title: "Audience retention",
    description: "Where viewers leave: the retention curve reduced to N buckets, the weakest stretches and, when the upload is linked to a studio render, the scenes under them. Often empty for small videos because YouTube withholds low-volume data.",
    input: { video: videoArg, buckets: z.number().int().min(5).max(50).default(20) },
    run({ db }, { video, buckets = 20 }: { video: string; buckets?: number }) {
      needChannel(db);
      const { upload, title } = videoRef(db, video);
      const curve = retention(db, video);
      const availability = retentionAvailability(db, video);
      if (!curve.rows.length) return { id: video, title, available: false, ...availability };
      const size = upload.seconds / buckets;
      const grouped = Array.from({ length: buckets }, (_, i) => {
        const part = curve.rows.filter((r) => Math.min(buckets - 1, Math.floor(Number(r.elapsedVideoTimeRatio) * buckets)) === i);
        const mean = (key: string) => (part.length ? part.reduce((n, r) => n + Number(r[key] ?? 0), 0) / part.length : null);
        return { fromSec: Math.round(i * size), watched: mean("audienceWatchRatio") === null ? null : round(mean("audienceWatchRatio")!, 3), relative: mean("relativeRetentionPerformance") === null ? null : round(mean("relativeRetentionPerformance")!, 3) };
      });
      const weakest = curve.intervals.filter((i) => i.relative != null).sort((a, b) => Number(a.relative) - Number(b.relative)).slice(0, 5)
        .map((i) => ({ fromSec: Math.round(i.from), toSec: Math.round(i.to), relative: round(Number(i.relative), 3), watched: num(i.watched), scenes: i.scenes.map((s) => s.id + (s.template ? ":" + s.template : "")) }));
      return { id: video, title, available: true, state: availability.state, asOf: availability.asOf, columns: "watched = share still watching; relative = versus similar-length videos", sceneLinks: curve.render !== null, buckets: grouped, weakest };
    },
  },
  {
    name: "get_video_script", group: "studio", title: "Video script",
    description: "A documentary's script. By default the outline: each chapter with word count and opening words. Pass chapter (1-based) for its full paragraphs. Includes version, status and source count, so approval state is explicit.",
    input: { project: projectArg, version: z.number().int().min(1).optional(), chapter: z.number().int().min(1).optional(), maxChars: z.number().int().min(500).max(20_000).default(8_000) },
    run({ db }, { project, version, chapter, maxChars = 8_000 }: { project: string; version?: number; chapter?: number; maxChars?: number }) {
      const found = findProject(db, project);
      const versions = db.select().from(scriptVersions).where(eq(scriptVersions.projectId, found.id)).orderBy(desc(scriptVersions.version)).all();
      const chosen = version ? versions.find((v) => v.version === version) : versions[0];
      if (!chosen) return { project: found.title, available: false, reason: versions.length ? `No version ${version}. Versions: ${versions.map((v) => v.version).join(", ")}` : "No script has been written yet." };
      const chapters = db.select().from(scriptChapters).where(eq(scriptChapters.versionId, chosen.id)).orderBy(asc(scriptChapters.position)).all();
      const head = { project: found.title, version: chosen.version, status: chosen.status, approved: chosen.status === "approved", words: chosen.wordCount, minutes: round(chosen.wordCount / WORDS_PER_MINUTE), title: chosen.title, summary: chosen.summary, versions: versions.map((v) => v.version) };
      if (chapter) {
        const c = chapters[chapter - 1];
        if (!c) throw new ToolInputError(`Chapter ${chapter} does not exist; there are ${chapters.length}.`);
        let text = c.paragraphs.map((p) => p.text).join("\n\n");
        const truncated = text.length > maxChars;
        if (truncated) text = text.slice(0, maxChars) + "…";
        return { ...head, chapter, title: c.title, words: c.wordCount, truncated, text, claims: c.facts.length };
      }
      return { ...head, chapters: chapters.map((c, i) => ({ n: i + 1, title: c.title, words: c.wordCount, claims: c.facts.length, opening: (c.paragraphs[0]?.text ?? "").slice(0, 140) })), next: "Pass chapter=N for a chapter's full text." };
    },
  },
  {
    name: "get_scene_timeline", group: "studio", title: "Scene timeline",
    description: "The planned scenes of a documentary in order with start time, length, visual template, source (animation, stock or AI), chapter and title. Lengths are measured from recorded narration once it exists; before that they are absent.",
    input: { project: projectArg, from: z.number().int().min(1).default(1).describe("First scene number."), limit: z.number().int().min(1).max(80).default(40) },
    run({ db, planning }, { project, from = 1, limit = 40 }: { project: string; from?: number; limit?: number }) {
      const found = findProject(db, project);
      const plan = latestPlan(planning, found.id);
      if (!plan) return { project: found.title, available: false, reason: "No scene plan yet. Approve the script and plan scenes first." };
      const version = db.select({ id: scriptVersions.id }).from(scriptVersions)
        .where(eq(scriptVersions.projectId, found.id)).orderBy(desc(scriptVersions.version)).get();
      let at = 0;
      const rows = plan.scenes.map(({ key, data }, i) => {
        const start = at;
        at += data.seconds ?? 0;
        return [i + 1, key, data.seconds != null ? round(start) : null, data.seconds != null ? round(data.seconds) : null, data.visual.template, data.source, data.overlay ? data.overlay.template : null, data.chapter, data.title.slice(0, 60)];
      });
      const templates = new Map<string, number>();
      for (const { data } of plan.scenes) templates.set(data.visual.template, (templates.get(data.visual.template) ?? 0) + 1);
      return {
        project: found.title, scenes: rows.length, measuredScenes: plan.scenes.filter((s) => s.data.seconds != null).length, totalSeconds: round(at), stale: plan.versionId !== version?.id,
        templates: Object.fromEntries([...templates].sort((a, b) => b[1] - a[1])),
        columns: ["n", "key", "startSec", "sec", "template", "source", "overlay", "chapter", "title"], rows: rows.slice(from - 1, from - 1 + limit),
        more: Math.max(0, rows.length - (from - 1 + limit)),
      };
    },
  },
  {
    name: "get_animation_inventory", group: "studio", title: "Animation inventory",
    description: "The shared library of rendered animations: counts by template and review status (approved, needs review, rejected), how often each is reused, and the least-used templates. Pass template to list its instances.",
    input: { template: z.string().max(60).optional(), review: z.enum(["needs_review", "approved", "rejected"]).optional(), limit: z.number().int().min(1).max(40).default(15) },
    run({ db }, { template, review, limit = 15 }: { template?: string; review?: "needs_review" | "approved" | "rejected"; limit?: number }) {
      const uses = new Map(db.select({ id: animationUsages.instanceId, n: count() }).from(animationUsages).groupBy(animationUsages.instanceId).all().map((r) => [r.id, r.n]));
      const all = listAnimations(db);
      const byTemplate = new Map<string, { instances: number; approved: number; needsReview: number; rejected: number; uses: number }>();
      for (const a of all) {
        const row = byTemplate.get(a.templateId) ?? { instances: 0, approved: 0, needsReview: 0, rejected: 0, uses: 0 };
        row.instances++;
        row[a.reviewStatus === "approved" ? "approved" : a.reviewStatus === "rejected" ? "rejected" : "needsReview"]++;
        row.uses += uses.get(a.id) ?? 0;
        byTemplate.set(a.templateId, row);
      }
      const base = { total: all.length, failedRenders: all.filter((a) => a.renderStatus === "failed").length, templates: byTemplate.size,
        note: "Only approved, successfully rendered animations are reused; rejected ones never are." };
      if (!template && !review) {
        return { ...base, byTemplate: Object.fromEntries([...byTemplate].sort((a, b) => b[1].instances - a[1].instances)) };
      }
      const list = listAnimations(db, { ...(template && { templateId: template }), ...(review && { reviewStatus: review }) });
      return { ...base, matching: list.length, instances: list.slice(0, limit).map((a) => ({ id: a.id, template: a.templateId, review: a.reviewStatus, render: a.renderStatus, uses: uses.get(a.id) ?? 0, description: a.description.slice(0, 100) })) };
    },
  },
  {
    name: "get_production_costs", group: "studio", title: "Production costs",
    description: "Money spent in USD: this month against the monthly limit, model calls by purpose and model, paid video clips, and per-documentary totals (writing, narration, clips). Prices come from config/pricing.json; amounts held for calls that may have been billed count as spent.",
    input: { project: projectArg.optional() },
    run({ db, planning }, { project }: { project?: string }) {
      const budget = getBudgetSettings(db);
      const month = usd(monthlySpend(db, Date.now(), false));
      const spent = (r: { actualMicros: number | null; reservedMicros: number }) => r.actualMicros ?? r.reservedMicros;
      const calls = db.select().from(aiCalls).all().filter((c) => !project || c.projectId === findProject(db, project).id);
      const group = new Map<string, { calls: number; usd: number; inputTokens: number; outputTokens: number }>();
      for (const c of calls) {
        const key = `${c.purpose.startsWith("speech:") ? "speech" : c.purpose} · ${c.model}${c.billing === "subscription" ? " (subscription)" : ""}`;
        const row = group.get(key) ?? { calls: 0, usd: 0, inputTokens: 0, outputTokens: 0 };
        row.calls++;
        row.usd += c.billing === "subscription" ? 0 : spent(c) / 1e6;
        row.inputTokens += c.inputTokens;
        row.outputTokens += c.outputTokens;
        group.set(key, row);
      }
      const clips = db.select().from(generations).all().filter((g) => !g.simulated && (!project || g.projectId === findProject(db, project).id));
      const perProject = db.select().from(projects).all().filter((p) => !project || p.id === findProject(db, project).id).map((p) => {
        const c = documentaryCost(planning, p.id);
        return { id: p.id, title: p.title, spentUsd: usd(c.spentMicros), writingUsd: usd(c.writingMicros), narrationUsd: usd(c.narrationMicros), clipsUsd: usd(c.clipsMicros), toComeUsd: usd(c.toComeMicros) };
      }).filter((p) => p.spentUsd > 0 || project).sort((a, b) => b.spentUsd - a.spentUsd);
      return {
        month: { spentUsd: month, limitUsd: budget.monthlyLimitUsd, usedPercent: round((month / budget.monthlyLimitUsd) * 100) },
        videoLimits: getVideoSettings(db),
        modelCalls: { count: calls.length, failed: calls.filter((c) => c.status === "failed").length, openReservations: calls.filter((c) => c.status === "reserved" || c.status === "needs_review").length,
          byKind: [...group].map(([name, v]) => ({ name, ...v, usd: round(v.usd, 2) })).sort((a, b) => b.usd - a.usd).slice(0, 12) },
        paidClips: { count: clips.length, usd: usd(clips.reduce((n, g) => n + spent(g), 0)) },
        projects: perProject.slice(0, 15),
      };
    },
  },
  {
    name: "get_video_quality_report", group: "studio", title: "Video quality report",
    description: "The automatic quality findings recorded for a documentary's latest render (errors, warnings, notes by technical, visual and editorial area), with the render's size and length. It is not the owner's final approval.",
    input: { project: projectArg },
    run({ db }, { project }: { project: string }) {
      const found = findProject(db, project);
      const render = db.select().from(renders).where(eq(renders.projectId, found.id)).orderBy(desc(renders.createdAt)).get();
      if (!render) return { project: found.title, available: false, reason: "No video has been rendered yet." };
      const findings = ((render.config as { quality?: Finding[] }).quality ?? []);
      const by = (level: Finding["level"]) => findings.filter((f) => f.level === level);
      return {
        project: found.title, render: render.id, at: new Date(render.createdAt).toISOString(), seconds: round(render.durationSeconds), size: `${render.width}x${render.height}@${render.fps}`,
        counts: { error: by("error").length, warning: by("warning").length, note: by("note").length },
        findings: findings.map((f) => ({ level: f.level, area: f.area, message: f.message.slice(0, 400) })),
        approval: "Human final approval is separate and is not recorded here.",
      };
    },
  },
  {
    name: "search_codebase", group: "code", title: "Search codebase",
    description: "Case-insensitive text (or regex) search through the repository's source, tests, docs and config. Returns at most 20 matching lines with path and line number. Secrets files, the data directory and node_modules are never searched.",
    input: { query: z.string().min(2).max(120), regex: z.boolean().default(false), folder: z.string().max(100).optional().describe("Limit to a folder such as src/planning."), limit: z.number().int().min(1).max(50).default(20) },
    run({ root }, { query, regex, folder, limit }: { query: string; regex?: boolean; folder?: string; limit?: number }) {
      try {
        return searchCodebase(root, query, { regex, folder, limit });
      } catch (error) {
        throw error instanceof FileAccessError ? new ToolInputError(error.message) : error;
      }
    },
  },
  {
    name: "read_project_file", group: "code", title: "Read project file",
    description: "Reads a text file from src, web/src, tests, docs, config, scripts or drizzle, or the README, CLAUDE.md, AGENTS.md or package.json. Up to 150 lines (max 400) from a start line, redacted for key-like strings. Use search_codebase first to find the path.",
    input: { path: z.string().min(1).max(200), from: z.number().int().min(1).default(1), lines: z.number().int().min(1).max(400).default(150) },
    run({ root }, { path: file, from, lines }: { path: string; from?: number; lines?: number }) {
      try {
        return readProjectFile(root, file, from, lines);
      } catch (error) {
        throw error instanceof FileAccessError ? new ToolInputError(error.message) : error;
      }
    },
  },
  {
    name: "get_development_tasks", group: "code", title: "Development tasks",
    description: "Open and finished work items read from docs/IMPROVEMENT_PLAN.md tables, plus the milestone states in docs/DEVELOPMENT_STATE.md. Dated notes can lag behind the code; verify before relying on them.",
    input: { status: z.enum(["open", "done", "all"]).default("open") },
    run({ root }, { status = "open" }: { status?: "open" | "done" | "all" }) {
      const read = (name: string) => {
        try {
          return readFileSync(path.join(root, "docs", name), "utf8");
        } catch {
          return "";
        }
      };
      const tasks: { section: string; id: string; task: string; size: string; done: boolean }[] = [];
      let section = "";
      for (const line of read("IMPROVEMENT_PLAN.md").split("\n")) {
        if (line.startsWith("#")) section = line.replace(/^#+\s*/, "");
        const cells = line.split("|").slice(1, -1).map((c) => c.trim());
        if (cells.length < 3 || !/^\d+$/.test(cells[0]!)) continue;
        const done = /~~/.test(cells[1]!) || /\bDone\b|\bBuilt\b/.test(cells[cells.length - 1]!);
        tasks.push({ section, id: cells[0]!, task: redact(cells[1]!.replaceAll("~~", "").replace(/\*\*/g, "").slice(0, 220)), size: cells[cells.length - 1]!.slice(0, 20), done });
      }
      const milestones = read("DEVELOPMENT_STATE.md").split("\n").map((l) => l.split("|").slice(1, -1).map((c) => c.trim()))
        .filter((c) => c.length === 3 && /^[\d.]+$/.test(c[0]!)).map(([step, scope, state]) => ({ step, scope: scope!.slice(0, 90), state }));
      const chosen = tasks.filter((t) => status === "all" || (status === "done") === t.done);
      return { status, count: chosen.length, tasks: chosen.slice(0, 40), milestones, source: "docs/IMPROVEMENT_PLAN.md, docs/DEVELOPMENT_STATE.md" };
    },
  },
  {
    name: "get_recent_changes", group: "code", title: "Recent changes",
    description: "The latest git commits (hash, date, subject, files and line counts) and the uncommitted working-tree changes (modified/untracked paths). Read-only git; no diffs or file contents.",
    input: { commits: z.number().int().min(1).max(30).default(8) },
    async run({ root }, { commits = 8 }: { commits?: number }) {
      const git = async (...args: string[]) => (await exec("git", args, { cwd: root, timeout: 10_000, maxBuffer: 2_000_000 })).stdout;
      try {
        const raw = await git("log", `-n${commits}`, "--shortstat", "--date=short", "--pretty=format:@@%h\t%ad\t%s");
        const log = raw.split("@@").filter(Boolean).map((block) => {
          const [head, ...rest] = block.trim().split("\n");
          const [hash, date, ...subject] = head!.split("\t");
          const stat = rest.join(" ");
          return { hash, date, subject: redact(subject.join("\t").slice(0, 140)), files: Number(/(\d+) files? changed/.exec(stat)?.[1] ?? 0), added: Number(/(\d+) insertions?/.exec(stat)?.[1] ?? 0), removed: Number(/(\d+) deletions?/.exec(stat)?.[1] ?? 0) };
        });
        const status = (await git("status", "--porcelain")).split("\n").filter(Boolean)
          .filter((l) => !/(\.env|secret|token|ytvault|client_secret|\.pem|\.key)/i.test(l));
        const modified = status.filter((l) => !l.startsWith("??"));
        const untracked = status.filter((l) => l.startsWith("??"));
        return { commits: log, uncommitted: { modified: modified.length, untracked: untracked.length,
          modifiedPaths: modified.slice(0, 30).map((l) => l.slice(3)), untrackedPaths: untracked.slice(0, 20).map((l) => l.slice(3)) } };
      } catch {
        return { available: false, reason: "git is not available or this is not a git checkout." };
      }
    },
  },
];

export const TOOLS: Tool[] = [...READ_TOOLS, ...AGENT_TOOLS];
export const toolByName = new Map(TOOLS.map((t) => [t.name, t]));
