import { and, desc, eq, lt, notLike } from "drizzle-orm";
import { parse } from "csv-parse/sync";
import type { Db } from "../db/client.ts";
import { renders, ytChannel, ytPackages, ytReports, ytVideos } from "../db/schema.ts";
import { GoogleError, type Row, type Video, type YouTube } from "./google.ts";

export const day = (date: string | number) => new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date(date));
export const shift = (date: string, amount: number) => new Date(Date.parse(date) + 86_400_000 * amount).toISOString().slice(0, 10);
export const current = (db: Db) => db.select().from(ytChannel).get();
export const videoId = /^[\w-]{11}$/;

export function store(db: Db, video: string, kind: string, start: string, end: string, rows: Row[], revision: string | null = null) {
  const values = { video, kind, start, end, rows, revision, fetched: Date.now() };
  db.insert(ytReports).values(values).onConflictDoUpdate({
    target: [ytReports.video, ytReports.kind, ytReports.start], set: values,
  }).run();
}

export function report(db: Db, video: string, kind: string, start?: string) {
  return db.select().from(ytReports).where(and(eq(ytReports.video, video), eq(ytReports.kind, kind),
    start ? eq(ytReports.start, start) : undefined)).orderBy(desc(ytReports.start)).get();
}

export function checkChannel(db: Db, id: string) {
  const previous = current(db);
  if (previous && previous.id !== id) throw new Error("Wrong channel. Choose the original channel or a separate DOCUMENTARY_DATA_DIR.");
}

// Only after every inventory page succeeds. Never match a film to an upload by title.
export function inventory(db: Db, channel: { id: string; title: string }, videos: Video[], now = Date.now()) {
  checkChannel(db, channel.id);
  db.transaction((tx) => {
    const values = { slot: 1, id: channel.id, title: channel.title, verified: now };
    tx.insert(ytChannel).values(values).onConflictDoUpdate({ target: ytChannel.slot, set: { title: channel.title, verified: now } }).run();
    const found = new Map(videos.map((v) => [v.id, v.published]));
    for (const { id, published } of tx.select().from(ytVideos).all()) {
      if (found.get(id) === published) continue;
      tx.delete(ytReports).where(and(eq(ytReports.video, id), notLike(ytReports.kind, "csv:%"),
        found.has(id) ? notLike(ytReports.kind, "reach%") : undefined)).run();
      if (found.has(id)) continue;
      tx.delete(ytVideos).where(eq(ytVideos.id, id)).run();
    }
    for (const { id, published, seconds, title, thumbnail } of videos) {
      tx.insert(ytVideos).values({ id, published, seconds }).onConflictDoUpdate({
        target: ytVideos.id, set: { published, seconds },
      }).run();
      const last = tx.select().from(ytPackages).where(eq(ytPackages.video, id)).orderBy(desc(ytPackages.observed)).get();
      if (!last || last.title !== title || (thumbnail && last.thumbnail !== thumbnail)) {
        tx.insert(ytPackages).values({ video: id, title, observed: now, thumbnail: thumbnail ?? last?.thumbnail ?? null }).run();
      } else if (last.observed < now - 29 * 86400_000) {
        tx.update(ytPackages).set({ observed: now }).where(and(eq(ytPackages.video, id), eq(ytPackages.observed, last.observed))).run();
      }
    }
    tx.delete(ytPackages).where(lt(ytPackages.observed, now - 30 * 86400_000)).run();
  });
}

export function link(db: Db, video: string, render: string | null) {
  const upload = db.select().from(ytVideos).where(eq(ytVideos.id, video)).get();
  if (!upload) throw new Error("Unknown video. Run youtube sync first.");
  if (render) {
    const film = db.select().from(renders).where(eq(renders.id, render)).get();
    if (!film || !upload.seconds || Math.abs(film.durationSeconds - upload.seconds) > 1.5) {
      throw new Error("Select the exact render with a matching duration.");
    }
  }
  db.update(ytVideos).set({ render }).where(eq(ytVideos.id, video)).run();
}

const basic = "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost";
const views = "views,estimatedMinutesWatched";
const suggested = { dimensions: "insightTrafficSourceDetail", metrics: views, filters: "insightTrafficSourceType==RELATED_VIDEO", sort: "-views", maxResults: "25" };
export const ages = [1, 7, 28];

async function history(db: Db, api: YouTube, video: string, since: string, until: string, full: boolean, warnings: string[]) {
  if (since > until) return;
  async function load(kind: string, startDate: string, endDate: string, params: Record<string, string>) {
    const cached = report(db, video, kind, startDate);
    if (!full && cached?.end === endDate && day(cached.fetched) > shift(endDate, 7)) return;
    const filters = [video && "video==" + video, params.filters].filter(Boolean).join(";");
    try {
      const rows = await api.analytics({ startDate, endDate, ...params, ...(filters && { filters }) });
      store(db, video, kind, startDate, endDate, rows);
    } catch (err) {
      if (!(err instanceof GoogleError && err.status === 400)) throw err;
      warnings.push((video || "channel") + " " + kind + " " + startDate + " rejected (400)");
    }
  }

  // Fixed annual chunks give resumable checkpoints without adding daily and lifetime totals.
  for (let start = since; start <= until;) {
    const last = start.slice(0, 4) + "-12-31";
    const end = last < until ? last : until;
    await load("daily", start, end, { dimensions: "day", metrics: basic, sort: "day" });
    await load("traffic", start, end, { dimensions: "day,insightTrafficSourceType", metrics: views, sort: "day,insightTrafficSourceType" });
    await load("geography", start, end, { dimensions: "country", metrics: views, sort: "-views" });
    await load("suggested", start, end, suggested);
    start = shift(end, 1);
  }
  await load("total", since, until, { metrics: basic });
  const recent = shift(until, -27);
  const start = since > recent ? since : recent;
  await load("recentTraffic", start, until, { dimensions: "insightTrafficSourceType", metrics: views, sort: "-views" });
  await load("recentCountries", start, until, { dimensions: "country", metrics: views, sort: "-views" });
  await load("recentSuggested", start, until, suggested);
  if (!video) return;
  const curve = { dimensions: "elapsedVideoTimeRatio", metrics: "audienceWatchRatio,relativeRetentionPerformance" };
  await load("retention", since, until, curve);
  await load("format", since, until, { dimensions: "creatorContentType", metrics: "views" });
  // Exclude the partial publication day. Use provider totals, never add averages.
  for (const age of ages) {
    const end = shift(since, age);
    if (end > until) continue;
    await load("age" + age, shift(since, 1), end, { metrics: basic });
    await load("retention" + age, shift(since, 1), end, curve);
    await load("suggested" + age, shift(since, 1), end, suggested);
  }
}

async function reach(db: Db, api: YouTube, channel: string, ids: Set<string>) {
  const jobs = await api.jobs();
  let downloaded = 0;
  for (const job of jobs) {
    const kind = job.reportTypeId.includes("combined") ? "reachCombined" : "reach";
    const reports = await api.reports(job.id);
    for (const item of reports.sort((a, b) => b.createTime.localeCompare(a.createTime))) {
      const date = day(item.startTime);
      const saved = report(db, "", kind, date);
      if (saved?.revision && saved.revision >= item.createTime) continue;
      const rows = parse(await api.download(item.downloadUrl), { columns: true, bom: true, skip_empty_lines: true }) as Row[];
      const grouped = new Map<string, Row[]>();
      for (const row of rows) {
        if (row.channel_id !== channel || typeof row.video_id !== "string" || row.video_thumbnail_impressions === undefined ||
            row.video_thumbnail_impressions_ctr === undefined) throw new Error("Unexpected reach report schema or channel.");
        if (!ids.has(row.video_id)) continue;
        const list = grouped.get(row.video_id) ?? [];
        list.push(row);
        grouped.set(row.video_id, list);
      }
      db.transaction(() => {
        db.delete(ytReports).where(and(eq(ytReports.kind, kind), eq(ytReports.start, date))).run();
        for (const [id, data] of grouped) store(db, id, kind, date, date, data, item.createTime);
        store(db, "", kind, date, date, [], item.createTime);
      });
      downloaded++;
    }
  }
  return { jobs: jobs.length, downloaded };
}

export async function sync(db: Db, api: YouTube, full = false, log = (_line: string) => {}) {
  const channel = await api.channel();
  checkChannel(db, channel.id);
  const videos = await api.videos(channel.uploads);
  inventory(db, channel, videos);
  const until = shift(day(Date.now()), -1);
  const warnings: string[] = [];
  let bulk;
  try {
    bulk = await reach(db, api, channel.id, new Set(videos.map((v) => v.id)));
    // Remembers that the job list was read, so "no job" and "never checked" are told apart.
    store(db, "", "reachJob", day(Date.now()), day(Date.now()), [{ jobs: bulk.jobs, downloaded: bulk.downloaded }]);
    if (!bulk.jobs) warnings.push("No reach job. Run youtube enable-reach or import CSV.");
  } catch (err) {
    warnings.push(err instanceof GoogleError ? "Reporting API " + err.message : "Reach download incomplete. Retry sync.");
  }
  log("Querying channel history through " + until);
  await history(db, api, "", day(channel.created), until, full, warnings);
  for (const [index, video] of videos.entries()) {
    log("Video " + (index + 1) + "/" + videos.length + " " + video.id);
    await history(db, api, video.id, day(video.published), until, full, warnings);
  }
  return { channel: channel.title, videos: videos.length, through: until, bulk, warnings };
}
