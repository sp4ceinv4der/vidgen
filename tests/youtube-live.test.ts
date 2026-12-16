// Current YouTube counters: parsing (null, never zero), quota cost, incremental writes, the refresh loop,
// separation from saved reports, the studio API and the MCP tools. Google is a fake `fetch`; nothing is sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { settings, ytCounterSamples, ytCounters } from "../src/db/schema.ts";
import { TOOLS, type ToolContext } from "../src/mcp/tools.ts";
import { ROOT_DIR } from "../src/paths.ts";
import { API } from "../src/server/contract.ts";
import { buildServer } from "../src/server/server.ts";
import { count, YouTube } from "../src/youtube/google.ts";
import { inventory, store } from "../src/youtube/history.ts";
import { forget, overview } from "../src/youtube/insights.ts";
import {
  allCounters, channelCounters, counterHistory, getLiveSettings, liveState, liveStep, refreshCounters, requestRefresh, setLiveSettings, videoCounters, MIN_GAP_MS,
} from "../src/youtube/live.ts";
import { destroy, testApp } from "./helpers.ts";

const CHANNEL = { id: "UCchannel1", title: "Flibustier" };
const vid = (n: number) => `video${String(n).padStart(6, "0")}`;
const upload = (id: string) => ({ id, title: id, published: "2026-01-02T03:00:00Z", seconds: 100, thumbnail: "a" });

/** A fake Google: mutable world state, a log of every request, and the quota units the client counted. */
function fakeGoogle(world: { videos: Record<string, Record<string, string> | undefined>; channelStats: Record<string, unknown>; uploads: string[]; fail?: number }) {
  const requests: { method: string; url: URL }[] = [];
  const send = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push({ method: init?.method ?? "GET", url });
    if (world.fail) return new Response("{}", { status: world.fail });
    if (url.pathname.endsWith("/channels")) {
      return Response.json({ items: [{ id: CHANNEL.id, statistics: world.channelStats, contentDetails: { relatedPlaylists: { uploads: "UUuploads" } } }] });
    }
    if (url.pathname.endsWith("/videos")) {
      const ids = url.searchParams.get("id")!.split(",");
      assert.ok(ids.length <= 50, "at most 50 ids per call");
      assert.equal(url.searchParams.get("part"), "statistics");
      assert.equal(url.searchParams.get("maxResults"), null, "maxResults is not allowed with an id filter");
      return Response.json({ items: ids.filter((id) => world.videos[id]).map((id) => ({ id, statistics: world.videos[id] })) });
    }
    if (url.pathname.endsWith("/playlistItems")) return Response.json({ items: world.uploads.map((videoId) => ({ contentDetails: { videoId } })) });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { api: new YouTube(async () => "token", send), requests };
}

const stats = (views: number, likes?: number, comments?: number) => ({ viewCount: String(views), ...(likes !== undefined && { likeCount: String(likes) }), ...(comments !== undefined && { commentCount: String(comments) }) });

function setup(t: { after: (fn: () => void) => void }, n = 2) {
  const context = testApp();
  t.after(() => destroy(context));
  const db = context.app.llm.db;
  inventory(db, CHANNEL, Array.from({ length: n }, (_, i) => upload(vid(i))));
  const world = {
    videos: Object.fromEntries(Array.from({ length: n }, (_, i) => [vid(i), stats(100 + i, 10, 2)])) as Record<string, Record<string, string> | undefined>,
    channelStats: { subscriberCount: "1230", viewCount: "5000", videoCount: String(n), hiddenSubscriberCount: false },
    uploads: [] as string[],
    fail: undefined as number | undefined,
  };
  return { context, db, world, ...fakeGoogle(world) };
}

test("count(): strings become integers; missing, blank and malformed become null, never zero", () => {
  assert.equal(count("1234"), 1234);
  assert.equal(count("0"), 0);
  assert.equal(count(undefined), null);
  assert.equal(count(""), null);
  assert.equal(count("abc"), null);
  assert.equal(count("-5"), null);
  assert.equal(count(null), null);
});

test("hidden likes, disabled comments and hidden subscribers are null, not zero", async (t) => {
  const { db, world, api } = setup(t, 1);
  world.videos[vid(0)] = stats(500); // no likeCount, no commentCount
  world.channelStats = { viewCount: "9000", videoCount: "1", hiddenSubscriberCount: true, subscriberCount: "777" };
  await refreshCounters(db, api, { now: 1_000_000 });
  assert.deepEqual([videoCounters(db, vid(0))?.views, videoCounters(db, vid(0))?.likes, videoCounters(db, vid(0))?.comments], [500, null, null]);
  const channel = channelCounters(db)!;
  assert.equal(channel.subscribers, null, "a hidden subscriber count is not published even if a number is present");
  assert.equal(channel.subscribersHidden, true);
  assert.equal(channel.views, 9000);
});

test("quota: one channels call plus one videos call per 50 videos; discovery only when the video count changes", async (t) => {
  const { db, world, api, requests } = setup(t, 120);
  const first = await refreshCounters(db, api, { now: 1_000_000 });
  // 1 channels + 3 videos (120 / 50) + 1 playlistItems (first ever run)
  assert.equal(first.units, 5);
  assert.equal(requests.filter((r) => r.url.pathname.endsWith("/videos")).length, 3);
  const second = await refreshCounters(db, api, { now: 1_000_000 + MIN_GAP_MS + 1 });
  assert.equal(second.units, 4, "no playlist request when the channel video count is unchanged");
  world.channelStats = { ...world.channelStats, videoCount: "121" };
  world.uploads = [vid(500)];
  world.videos[vid(500)] = stats(7, 1, 0);
  const third = await refreshCounters(db, api, { now: 1_000_000 + 3 * MIN_GAP_MS });
  assert.deepEqual(third.discovered, [vid(500)]);
  assert.equal(third.units, 1 + 1 + 3);
  assert.equal(videoCounters(db, vid(500))?.views, 7);
  assert.equal(allCounters(db).find((v) => v.id === vid(500))?.inventoried, false, "a new upload shows as not yet synced");
  assert.ok(requests.every((r) => r.method === "GET"), "the counters path only reads");
  assert.equal(api.units, 5 + 4 + 5);
});

test("incremental: unchanged counters only move `fetched`; changes append one sample", async (t) => {
  const { db, world, api } = setup(t, 1);
  await refreshCounters(db, api, { now: 1_000_000 });
  const a = db.select().from(ytCounters).get()!;
  assert.deepEqual([a.fetched, a.changed], [1_000_000, 1_000_000]);
  await refreshCounters(db, api, { now: 2_000_000 });
  const b = db.select().from(ytCounters).get()!;
  assert.deepEqual([b.fetched, b.changed], [2_000_000, 1_000_000]);
  assert.equal(db.select().from(ytCounterSamples).all().length, 1);
  world.videos[vid(0)] = stats(150, 10, 2);
  const result = await refreshCounters(db, api, { now: 3_000_000 });
  assert.equal(result.changed, 1);
  assert.deepEqual(counterHistory(db, vid(0)).map((s) => s.views), [100, 150]);
  assert.equal(db.select().from(ytCounters).get()!.changed, 3_000_000);
});

test("a video YouTube stops returning keeps its last numbers, is flagged, and is never zeroed", async (t) => {
  const { db, world, api } = setup(t, 2);
  await refreshCounters(db, api, { now: 1_000_000 });
  world.videos[vid(1)] = undefined;
  const result = await refreshCounters(db, api, { now: 2_000_000 });
  assert.deepEqual(result.missing, [vid(1)]);
  const kept = videoCounters(db, vid(1))!;
  assert.equal(kept.views, 101);
  assert.equal(kept.notReturnedSince, new Date(2_000_000).toISOString());
  world.videos[vid(1)] = stats(120, 10, 2);
  await refreshCounters(db, api, { now: 3_000_000 });
  assert.equal(videoCounters(db, vid(1))?.notReturnedSince, undefined);
});

test("cache: a second refresh inside a minute sends nothing; force overrides", async (t) => {
  const { db, api, requests } = setup(t);
  await refreshCounters(db, api, { now: 1_000_000 });
  const sent = requests.length;
  const cached = await refreshCounters(db, api, { now: 1_000_000 + 30_000 });
  assert.equal(cached.skipped, "recent");
  assert.equal(cached.units, 0);
  assert.equal(requests.length, sent);
  assert.equal((await refreshCounters(db, api, { now: 1_000_000 + 30_000, force: true })).skipped, null);
});

test("current counters never touch saved reports, and reports never feed counters", async (t) => {
  const { db, api } = setup(t, 1);
  store(db, vid(0), "total", "2026-01-02", "2026-12-14", [{ views: 4242 }]);
  const before = JSON.stringify(overview(db, 7));
  await refreshCounters(db, api, { now: 1_000_000 });
  assert.equal(JSON.stringify(overview(db, 7)), before, "the report overview is unchanged by a counter refresh");
  assert.equal(videoCounters(db, vid(0))?.views, 100, "counters come from the Data API, not from the 4242 in the report");
});

test("the loop: first run is due at once, then every interval; a request wakes it early; failures back off", async (t) => {
  const { db, api, world, requests } = setup(t, 1);
  assert.equal(getLiveSettings(db).intervalMinutes, 15);
  let state = { pid: 1, startedAt: 0, heartbeatAt: 0, lastCycleAt: null, lastTryAt: null, lastError: null, nextDueAt: null, unitsDay: "", unitsToday: 0 } as Parameters<typeof liveStep>[2];
  const T = 10_000_000_000;
  state = await liveStep(db, api, state, T);
  assert.equal(state.lastCycleAt, T);
  assert.equal(state.nextDueAt, T + 15 * 60_000);
  const sent = requests.length;
  state = await liveStep(db, api, state, T + 5 * 60_000);
  assert.equal(requests.length, sent, "not due yet");
  assert.equal(liveState(db, T + 5 * 60_000).running, true);
  requestRefresh(db, T + 5 * 60_000 + 1);
  assert.equal(liveState(db, T + 5 * 60_000 + 1).refreshPending, true);
  state = await liveStep(db, api, state, T + 5 * 60_000 + 2);
  assert.ok(requests.length > sent, "an owner request refreshes before the interval");
  assert.equal(liveState(db, T + 5 * 60_000 + 2).refreshPending, false);
  assert.equal(liveState(db, T + 5 * 60_000 + 2).nextDueAt, new Date(T + 5 * 60_000 + 2 + 15 * 60_000).toISOString());
  assert.equal(liveState(db, T + 10 * 60_000 + 1_000_000).running, false, "a stale heartbeat reads as not running");
  assert.match(liveState(db, T + 99_000_000).start ?? "", /youtube live/);
  // A quota error is recorded, counters are kept, and the next try waits four intervals.
  world.fail = 403;
  const failedAt = T + 40 * 60_000;
  state = await liveStep(db, api, state, failedAt);
  assert.match(state.lastError ?? "", /HTTP 403/);
  assert.equal(state.nextDueAt, failedAt + 4 * 15 * 60_000);
  assert.equal(videoCounters(db, vid(0))?.views, 100, "failure leaves the last good numbers");
  assert.ok(state.unitsToday > 0);
});

test("interval is configurable between 5 and 1440 minutes", (t) => {
  const { db } = setup(t);
  assert.equal(setLiveSettings(db, { intervalMinutes: 30 }).intervalMinutes, 30);
  assert.throws(() => setLiveSettings(db, { intervalMinutes: 4 }));
  assert.throws(() => setLiveSettings(db, { intervalMinutes: 1441 }));
  assert.throws(() => setLiveSettings(db, { intervalMinutes: 15.5 }));
  assert.equal(getLiveSettings(db).intervalMinutes, 30);
});

test("studio API: reads counters, leaves a refresh request, validates the interval, contacts nobody", async (t) => {
  const { context, db, api } = setup(t, 1);
  await refreshCounters(db, api, { now: Date.now() });
  const server = buildServer(context.app);
  const live = (await server.inject({ url: API + "/youtube/live" })).json();
  assert.equal(live.videos[0].views, 100);
  assert.equal(live.state.running, false);
  assert.match(live.note, /not zero/);
  const post = await server.inject({ method: "POST", url: API + "/youtube/live/refresh" });
  assert.equal(post.statusCode, 200);
  assert.ok(db.select().from(settings).where(eq(settings.key, "yt-live-request")).get());
  assert.equal((await server.inject({ method: "PUT", url: API + "/youtube/live/settings", payload: { intervalMinutes: 2 } })).statusCode, 400);
  assert.equal((await server.inject({ method: "PUT", url: API + "/youtube/live/settings", payload: { intervalMinutes: 60 } })).json().state.intervalMinutes, 60);
});

test("MCP tools: current counters beside, not inside, report data; periods and retrieval times are stated", async (t) => {
  const { context, db, api, world } = setup(t, 2);
  store(db, vid(0), "total", "2026-01-02", "2026-12-14", [{ views: 4242, estimatedMinutesWatched: 9 }]);
  store(db, "", "total", "2020-01-01", "2026-12-14", [{ views: 99999 }]);
  store(db, vid(0), "age7", "2026-01-03", "2026-01-09", [{ views: 30 }]);
  world.videos[vid(1)] = stats(321); // likes and comments not supplied
  await refreshCounters(db, api, { now: 1_800_000_000_000 });
  const ctx: ToolContext = { db, dataDir: context.dataDir, root: ROOT_DIR, planning: context.app.planning };
  const tool = (name: string) => TOOLS.find((x) => x.name === name)!;

  const video = await tool("get_video_analytics").run(ctx, { video: vid(0) }) as Record<string, any>;
  assert.equal(video.current.views, 100);
  assert.equal(video.current.period, "lifetime_to_date");
  assert.equal(video.current.retrievedAt, new Date(1_800_000_000_000).toISOString());
  assert.equal(video.total.views, 4242, "report totals are untouched and not replaced by counters");
  assert.equal(video.historicalPeriods.total.from, "2026-01-02");
  assert.equal(video.historicalPeriods.total.to, "2026-12-14");
  assert.ok(video.historicalPeriods.total.retrievedAt);
  assert.equal(video.historicalPeriods.day7.to, "2026-01-09");
  assert.equal(video.historicalPeriods.day28, null, "an absent report period is null");
  assert.match(video.freshness, /never to be added or compared/);

  const channel = await tool("get_channel_analytics").run(ctx, { days: 7 }) as Record<string, any>;
  assert.equal(channel.current.subscribers, 1230);
  assert.equal(channel.lifetime.views, 99999);
  assert.equal(channel.lifetime.from, "2020-01-01");
  assert.ok(channel.lifetime.retrievedAt);
  assert.equal(channel.liveSync.running, false);
  assert.equal(channel.videos.find((v: any) => v.id === vid(1)).current.views, 321);
  assert.equal(channel.videos.find((v: any) => v.id === vid(1)).views, null, "no report means null, and the counter does not fill it in");

  const cmp = await tool("compare_videos").run(ctx, { videos: [vid(0), vid(1)] }) as Record<string, any>;
  assert.equal(cmp.videos[1].current.likes, null);
  assert.equal(cmp.videos[1].current.comments, null);
  assert.equal(cmp.videos[1].lifetime, null);
  assert.equal(cmp.videos[0].first7DaysPeriod.to, "2026-01-09");
  assert.ok(TOOLS.every((x) => x.name !== "refresh_counters"), "MCP cannot trigger a Google request");
});

test("with no counters fetched, tools say null rather than zero", async (t) => {
  const { context, db } = setup(t, 1);
  const ctx: ToolContext = { db, dataDir: context.dataDir, root: ROOT_DIR, planning: context.app.planning };
  const video = await TOOLS.find((x) => x.name === "get_video_analytics")!.run(ctx, { video: vid(0) }) as Record<string, any>;
  assert.equal(video.current, null);
  assert.equal(channelCounters(db), null);
});

test("disconnect removes counters, samples and live state", async (t) => {
  const { db, api } = setup(t, 1);
  await refreshCounters(db, api, { now: 1_000_000 });
  requestRefresh(db);
  forget(db);
  assert.deepEqual([allCounters(db).length, db.select().from(ytCounterSamples).all().length, channelCounters(db)], [0, 0, null]);
  assert.equal(db.select().from(settings).where(eq(settings.key, "yt-live-request")).get(), undefined);
});

test("the counters code only reads: no request bodies, no write endpoints", async () => {
  const { readFileSync } = await import("node:fs");
  for (const file of ["../src/youtube/live.ts", "../src/youtube/google.ts"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /videos\.(update|insert|delete)|playlistItems\.(insert|update|delete)|comments\.(insert|delete)|\/(videos|playlists|comments)\/(insert|delete)/i);
  }
  const live = readFileSync(new URL("../src/youtube/live.ts", import.meta.url), "utf8");
  assert.doesNotMatch(live, /\bmethod\s*:|\.request\(|fetch\(/, "live.ts talks to Google only through the typed read methods");
});
