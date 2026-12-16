// Current YouTube counters (Data API v3), refreshed on a schedule. Strictly separate from history.ts, which
// holds delayed Analytics and Reporting API reports for explicit date ranges. Nothing here reads, writes or
// derives from those reports, and a counter YouTube does not supply stays null, never zero.
//
// Credentials stay in the encrypted vault: this module is driven by `youtube live` in a terminal, which
// unlocks the vault once. The studio and MCP only read the tables and may leave a refresh request.
import { desc, eq, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { settings, ytChannelCounters, ytCounterSamples, ytCounters, ytVideos } from "../db/schema.ts";
import { GoogleError, type Counters, type YouTube } from "./google.ts";
import { checkChannel, day } from "./history.ts";

export const MIN_INTERVAL_MINUTES = 5;
export const MAX_INTERVAL_MINUTES = 1_440;
export const DEFAULT_INTERVAL_MINUTES = 15;
/** A manual refresh inside this window reuses the cached answer instead of spending quota. */
export const MIN_GAP_MS = 60_000;
const SAMPLE_KEEP_DAYS = 90;
const ALIVE_MS = 30_000;
/** After a quota or permission error, wait this many intervals before trying again. */
const BACKOFF_INTERVALS = 4;

// ---- Settings, status and requests (rows in `settings`) ----

const liveSettings = z.object({ intervalMinutes: z.number().int().min(MIN_INTERVAL_MINUTES).max(MAX_INTERVAL_MINUTES) });
export type LiveSettings = z.infer<typeof liveSettings>;

const status = z.object({
  pid: z.number(), startedAt: z.number(), heartbeatAt: z.number(),
  lastCycleAt: z.number().nullable(), lastTryAt: z.number().nullable(), lastError: z.string().nullable(), nextDueAt: z.number().nullable(),
  /** Requests this process sent to the Data API on the current Pacific day, one quota unit each. */
  unitsDay: z.string(), unitsToday: z.number(),
});
type Status = z.infer<typeof status>;

const read = (db: Db, key: string) => db.select().from(settings).where(eq(settings.key, key)).get()?.value;
const write = (db: Db, key: string, value: unknown) =>
  db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();

export function getLiveSettings(db: Db): LiveSettings {
  const parsed = liveSettings.safeParse(read(db, "yt-live"));
  return parsed.success ? parsed.data : { intervalMinutes: DEFAULT_INTERVAL_MINUTES };
}
export function setLiveSettings(db: Db, value: LiveSettings): LiveSettings {
  const checked = liveSettings.parse(value);
  write(db, "yt-live", checked);
  return checked;
}

/** The studio's refresh button. It cannot contact Google; it leaves a note for the running `youtube live`. */
export function requestRefresh(db: Db, now = Date.now()) {
  write(db, "yt-live-request", { at: now });
}
const pendingRequest = (db: Db) => z.object({ at: z.number() }).safeParse(read(db, "yt-live-request")).data?.at ?? null;

// ---- One refresh ----

export interface RefreshResult {
  skipped: "recent" | null;
  fetchedAt: number;
  videos: number;
  changed: number;
  missing: string[];
  discovered: string[];
  /** Data API requests this refresh sent (1 quota unit each). */
  units: number;
}

const same = (a: Counters, b: Counters) => a.views === b.views && a.likes === b.likes && a.comments === b.comments;

/**
 * Fetches current counters for the channel and every known video, writing only what changed.
 * Cost per call: 1 channels.list + ceil(videos / 50) videos.list, plus 1 playlistItems.list only when the
 * channel's public video count differs from the last time (a new upload, or a removal).
 */
export async function refreshCounters(db: Db, api: YouTube, options: { now?: number; force?: boolean } = {}): Promise<RefreshResult> {
  const now = options.now ?? Date.now();
  const last = db.select({ at: sql<number | null>`max(${ytChannelCounters.fetched})` }).from(ytChannelCounters).get()?.at ?? null;
  if (!options.force && last !== null && now - last < MIN_GAP_MS) {
    return { skipped: "recent", fetchedAt: last, videos: 0, changed: 0, missing: [], discovered: [], units: 0 };
  }
  const before = api.units;
  const channel = await api.channelCounters();
  checkChannel(db, channel.id);
  const previous = db.select().from(ytChannelCounters).where(eq(ytChannelCounters.channel, channel.id)).get();

  const known = new Set([...db.select({ id: ytVideos.id }).from(ytVideos).all().map((v) => v.id), ...db.select({ id: ytCounters.video }).from(ytCounters).all().map((v) => v.id)]);
  const discovered: string[] = [];
  if (channel.uploads && (!previous || previous.videos !== channel.videos)) {
    for (const id of await api.recentUploadIds(channel.uploads)) if (!known.has(id)) { known.add(id); discovered.push(id); }
  }

  const ids = [...known].sort();
  const fresh = ids.length ? await api.videoCounters(ids) : new Map<string, Counters>();
  let changed = 0;
  const missing: string[] = [];
  db.transaction((tx) => {
    for (const id of ids) {
      const value = fresh.get(id);
      const old = tx.select().from(ytCounters).where(eq(ytCounters.video, id)).get();
      if (!value) {
        // Gone or private: keep the last numbers, say since when they are not confirmed, and never write zero.
        if (old) tx.update(ytCounters).set({ missingSince: old.missingSince ?? now }).where(eq(ytCounters.video, id)).run();
        missing.push(id);
        continue;
      }
      const moved = !old || !same(old, value);
      if (moved) {
        changed++;
        tx.insert(ytCounterSamples).values({ video: id, fetched: now, ...value }).onConflictDoNothing().run();
      }
      tx.insert(ytCounters).values({ video: id, ...value, fetched: now, changed: now, missingSince: null }).onConflictDoUpdate({
        target: ytCounters.video,
        set: { ...value, fetched: now, missingSince: null, ...(moved && { changed: now }) },
      }).run();
    }
    const channelMoved = !previous || previous.subscribers !== channel.subscribers || previous.views !== channel.views || previous.videos !== channel.videos;
    tx.insert(ytChannelCounters).values({ channel: channel.id, subscribers: channel.subscribers, hiddenSubscribers: channel.hiddenSubscribers, views: channel.views, videos: channel.videos, uploads: channel.uploads, fetched: now, changed: now })
      .onConflictDoUpdate({
        target: ytChannelCounters.channel,
        set: { subscribers: channel.subscribers, hiddenSubscribers: channel.hiddenSubscribers, views: channel.views, videos: channel.videos, uploads: channel.uploads, fetched: now, ...(channelMoved && { changed: now }) },
      }).run();
    tx.delete(ytCounterSamples).where(lt(ytCounterSamples.fetched, now - SAMPLE_KEEP_DAYS * 86_400_000)).run();
  });
  return { skipped: null, fetchedAt: now, videos: ids.length - missing.length, changed, missing, discovered, units: api.units - before };
}

// ---- The loop ----

const emptyStatus = (now: number): Status => ({ pid: process.pid, startedAt: now, heartbeatAt: now, lastCycleAt: null, lastTryAt: null, lastError: null, nextDueAt: null, unitsDay: day(now), unitsToday: 0 });

/**
 * One decision of the loop: run a refresh if one is due or the owner asked for one, then record status.
 * Pure of timers so tests can drive it with a fake clock.
 */
export async function liveStep(db: Db, api: YouTube, state: Status, now = Date.now()): Promise<Status> {
  const interval = getLiveSettings(db).intervalMinutes * 60_000;
  const asked = pendingRequest(db);
  const manual = asked !== null && (state.lastTryAt === null || asked > state.lastTryAt);
  const due = state.nextDueAt === null || now >= state.nextDueAt;
  let next: Status = { ...state, heartbeatAt: now, unitsDay: day(now), unitsToday: day(now) === state.unitsDay ? state.unitsToday : 0 };
  if (due || manual) {
    const before = api.units;
    try {
      // A manual request skips the wait but not the 60-second cache: data under a minute old answers it.
      await refreshCounters(db, api, { now });
      next = { ...next, lastCycleAt: now, lastTryAt: now, lastError: null, nextDueAt: now + interval };
    } catch (error) {
      // A failed try still consumes the request, so a failing refresh is not repeated every few seconds.
      const quotaOrAccess = error instanceof GoogleError && (error.status === 403 || error.status === 401);
      next = { ...next, lastTryAt: now, lastError: error instanceof Error ? error.message : String(error), nextDueAt: now + interval * (quotaOrAccess ? BACKOFF_INTERVALS : 1) };
    }
    next.unitsToday += api.units - before;
  }
  write(db, "yt-live-status", next);
  return next;
}

export async function runLive(db: Db, api: YouTube, options: { signal?: AbortSignal; log?: (line: string) => void; pollMs?: number } = {}) {
  const log = options.log ?? (() => {});
  let state = emptyStatus(Date.now());
  log(`Live counters every ${getLiveSettings(db).intervalMinutes} minutes. Press Ctrl+C to stop.`);
  while (!options.signal?.aborted) {
    const previous = state.lastTryAt;
    state = await liveStep(db, api, state);
    if (state.lastTryAt !== previous) log(state.lastError ? `Refresh failed: ${state.lastError}` : `Refreshed at ${new Date(state.lastTryAt!).toISOString()} (${state.unitsToday} quota units today)`);
    await new Promise((resolve) => { const t = setTimeout(resolve, options.pollMs ?? 5_000); options.signal?.addEventListener("abort", () => { clearTimeout(t); resolve(undefined); }, { once: true }); });
  }
  // A stopped loop must not read as running.
  write(db, "yt-live-status", { ...state, heartbeatAt: 0 });
}

// ---- Reading ----

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

export function liveState(db: Db, now = Date.now()) {
  const parsed = status.safeParse(read(db, "yt-live-status"));
  const s = parsed.success ? parsed.data : null;
  const running = !!s && now - s.heartbeatAt < ALIVE_MS;
  const request = pendingRequest(db);
  return {
    intervalMinutes: getLiveSettings(db).intervalMinutes,
    running,
    lastCycleAt: iso(s?.lastCycleAt ?? null),
    nextDueAt: running ? iso(s?.nextDueAt ?? null) : null,
    lastError: s?.lastError ?? null,
    quotaUnitsToday: s && s.unitsDay === day(now) ? s.unitsToday : 0,
    refreshPending: request !== null && running && (s?.lastTryAt ?? 0) < request,
    start: running ? null : "npm run cli -- youtube live",
  };
}

/** What counters mean and how fresh they can be; shown with the numbers so nobody mistakes them for reports. */
export const COUNTER_NOTE = "Current lifetime counters from YouTube Data API v3 at retrievedAt. They are not date-ranged and are not comparable to Analytics report totals, which are delayed and cover a stated period. A null value was not supplied by YouTube (hidden or disabled), it is not zero.";

const shape = (row: { views: number | null; likes: number | null; comments: number | null; fetched: number; changed: number; missingSince: number | null }) => ({
  views: row.views, likes: row.likes, comments: row.comments,
  retrievedAt: new Date(row.fetched).toISOString(), changedAt: new Date(row.changed).toISOString(),
  ...(row.missingSince !== null && { notReturnedSince: new Date(row.missingSince).toISOString() }),
});

/** Current counters for one video, or null when none were ever fetched. */
export function videoCounters(db: Db, video: string) {
  const row = db.select().from(ytCounters).where(eq(ytCounters.video, video)).get();
  return row ? { source: "youtube-data-api-v3:videos.list(part=statistics)", period: "lifetime_to_date", ...shape(row) } : null;
}

export function channelCounters(db: Db) {
  const row = db.select().from(ytChannelCounters).get();
  if (!row) return null;
  return {
    source: "youtube-data-api-v3:channels.list(part=statistics)", period: "lifetime_to_date",
    subscribers: row.subscribers, subscribersHidden: row.hiddenSubscribers, views: row.views, videos: row.videos,
    retrievedAt: new Date(row.fetched).toISOString(), changedAt: new Date(row.changed).toISOString(),
  };
}

/** Every video's current counters, newest upload first, for the studio panel. */
export function allCounters(db: Db) {
  const rows = db.select().from(ytCounters).all();
  const published = new Map(db.select({ id: ytVideos.id, published: ytVideos.published }).from(ytVideos).all().map((v) => [v.id, v.published]));
  return rows.map((r) => ({ id: r.video, inventoried: published.has(r.video), published: published.get(r.video) ?? null, ...shape(r) }))
    .sort((a, b) => (b.published ?? "9").localeCompare(a.published ?? "9"));
}

/** Recent changes for a video, oldest first, so growth between fetches is visible. */
export function counterHistory(db: Db, video: string, limit = 50) {
  return db.select().from(ytCounterSamples).where(eq(ytCounterSamples.video, video)).orderBy(desc(ytCounterSamples.fetched)).limit(limit).all().reverse()
    .map((s) => ({ at: new Date(s.fetched).toISOString(), views: s.views, likes: s.likes, comments: s.comments }));
}

/** For `youtube disconnect`: current counters are API data and go with the rest. */
export function forgetCounters(db: Db) {
  db.delete(ytCounterSamples).run();
  db.delete(ytCounters).run();
  db.delete(ytChannelCounters).run();
  db.delete(settings).where(inArray(settings.key, ["yt-live-status", "yt-live-request"])).run();
}

