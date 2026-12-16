import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { openDatabase } from "../src/db/client.ts";
import { renders } from "../src/db/schema.ts";
import { createProject } from "../src/services/projects.ts";
import { accessToken, authorize, loadGrant, saveGrant } from "../src/youtube/auth.ts";
import { buildServer } from "../src/server/server.ts";
import { API } from "../src/server/contract.ts";
import { testApp, destroy } from "./helpers.ts";
import { YouTube } from "../src/youtube/google.ts";
import { importCsv } from "../src/youtube/import.ts";
import { checkChannel, day, inventory, link, shift, store, sync } from "../src/youtube/history.ts";
import { forget, overview, reports, retention } from "../src/youtube/insights.ts";

function setup(t: TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), "yt-local-"));
  const db = openDatabase(dir);
  t.after(() => { db.$client.close(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, db };
}

const id = "abcdefghijk";
const channel = { id: "channel1", title: "Test" };
const video = { id, title: "Test", published: "2025-01-02T03:00:00Z", seconds: 100, thumbnail: "a" };

test("desktop callback validates state, PKCE and the exact two read-only scopes", { timeout: 10000 }, async (t) => {
  const { dir } = setup(t);
  const file = path.join(dir, "client.json");
  writeFileSync(file, JSON.stringify({ installed: { client_id: "desktop", client_secret: "secret" } }));
  const announced = Promise.withResolvers<string>();
  const pending = authorize(file, announced.resolve, async (_, init) => {
    const fields = init?.body as URLSearchParams;
    const challenge = createHash("sha256").update(fields.get("code_verifier")!).digest("base64url");
    assert.equal(challenge, url.searchParams.get("code_challenge"));
    return Response.json({ scope: url.searchParams.get("scope"), access_token: "temp", refresh_token: "renew", expires_in: 3600 });
  });
  const url = new URL(await announced.promise);
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("scope"), "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly");
  const redirect = url.searchParams.get("redirect_uri")!;
  assert.equal(new URL(redirect).hostname, "127.0.0.1");
  assert.equal((await fetch(redirect + "?code=fake&state=no")).status, 400);
  assert.equal((await fetch(redirect + "?code=good&state=" + url.searchParams.get("state"))).status, 200);
  assert.equal((await pending).refresh_token, "renew");
});

test("studio reads saved reports without a Google token", async () => {
  const context = testApp();
  const server = buildServer(context.app);
  try {
    inventory(context.app.db, channel, [video]);
    const response = await server.inject({ url: API + "/youtube?age=28" });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.json().videos[0].title, video.title);
    assert.equal((await server.inject({ url: API + "/youtube?age=2" })).statusCode, 400);
  } finally {
    await server.close();
    destroy(context);
  }
});

test("vault encrypts and authenticates the grant, refreshes and persists rotation", async (t) => {
  const { dir } = setup(t);
  const file = path.join(dir, "test.ytvault");
  const credentials = { client_id: "desktop", client_secret: "hidden-secret", refresh_token: "sensitive-token" };
  const password = "my test passphrase";
  saveGrant(file, password, credentials);
  assert.ok(!readFileSync(file).includes(credentials.refresh_token));
  assert.throws(() => loadGrant(file, password + "x"), /unlock/);
  let calls = 0;
  const token = accessToken(loadGrant(file, password), (g) => saveGrant(file, password, g), async (url, options) => {
    assert.equal(url, "https://oauth2.googleapis.com/token");
    assert.equal(options?.method, "POST");
    return Response.json({ access_token: String(++calls), expires_in: 3600, refresh_token: "rotated" });
  });
  assert.equal(await token(), "1");
  assert.equal(await token(), "1");
  assert.equal(await token(true), "2");
  assert.equal(loadGrant(file, password).refresh_token, "rotated");
});

test("backfill follows inventory pages, refreshes authorization and replaces revised reports", async (t) => {
  const { db } = setup(t);
  const yesterday = shift(day(Date.now()), -1);
  const published = shift(yesterday, -40) + "T20:00:00Z";
  let revision = 1;
  let files = 0;
  let suggested = false;
  const api = new YouTube(async (refresh) => refresh ? "valid" : "expired", async (input, init) => {
    const url = new URL(String(input));
    const p = url.searchParams;
    assert.equal(init?.method, "GET");
    if (new Headers(init?.headers).get("Authorization") === "Bearer expired") return new Response(null, { status: 401 });
    if (url.pathname.endsWith("/channels")) return Response.json({ items: [{ ...channel, snippet: { title: channel.title, publishedAt: published },
      contentDetails: { relatedPlaylists: { uploads: "list" } } }] });
    if (url.pathname.endsWith("/playlistItems")) return Response.json(p.has("pageToken")
      ? { items: [{ contentDetails: { videoId: id } }] } : { nextPageToken: "next" });
    if (url.pathname.endsWith("/videos")) return Response.json({ items: [{ id, snippet: { title: video.title, publishedAt: published }, contentDetails: { duration: "PT1M40S" } }] });
    if (url.pathname.endsWith("/jobs")) return Response.json({ jobs: [{ id: "job", reportTypeId: "channel_reach_basic_a1" }] });
    if (url.pathname.endsWith("/job/reports")) return Response.json({ reports: [{ startTime: yesterday + "T08:00:00Z",
      createTime: "2025-05-0" + revision + "T12:00:00Z", downloadUrl: "https://youtubereporting.googleapis.com/media/test" }] });
    if (url.pathname === "/media/test") {
      files++;
      return new Response("date,channel_id,video_id,video_thumbnail_impressions,video_thumbnail_impressions_ctr\n20250101,channel1," + id + "," + revision + ",0.04\n");
    }
    assert.equal(url.origin, "https://youtubeanalytics.googleapis.com");
    if (p.get("dimensions") === "insightTrafficSourceDetail") {
      if (p.get("filters") === "video==" + id + ";insightTrafficSourceType==RELATED_VIDEO") suggested = true;
      assert.equal(p.get("maxResults"), "25");
      return Response.json({ columnHeaders: [{ name: "insightTrafficSourceDetail" }, { name: "views" }], rows: [["test-source", 19]] });
    }
    return Response.json({ columnHeaders: [{ name: "views" }], rows: [[122]] });
  });
  await sync(db, api);
  await sync(db, api);
  assert.equal(files, 1);
  revision++;
  await sync(db, api);
  assert.equal(files, 2);
  assert.ok(suggested);
  const result = overview(db).videos[0]!;
  assert.equal(result.reach?.stats?.video_thumbnail_impressions, "2");
  assert.equal(result.period?.start, shift(day(published), 1));
  assert.equal(result.period?.end, shift(day(published), 7));
  assert.equal(result.packages.length, 1);
  assert.equal(result.seconds, 100);
  assert.ok(result.reviews.some((r) => r.includes("test-source")));
  assert.throws(() => checkChannel(db, "different"), /Wrong channel/);
  await assert.rejects(api.download("https://example.com/"), /origin/);
});

test("only explicit reach setup posts, reuses a current subscription", async () => {
  let created = 0;
  const job = { id: "1", reportTypeId: "channel_reach_basic_a1" };
  const api = new YouTube(async () => "token", async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://youtubereporting.googleapis.com");
    if (init?.method === "POST") {
      assert.equal(url.pathname, "/v1/jobs");
      created++;
      return Response.json(job);
    }
    return Response.json({ jobs: created ? [job] : [], reportTypes: [{ id: job.reportTypeId }] });
  });
  await api.enableReach();
  await api.enableReach();
  assert.equal(created, 1);
});

test("exact render mapping includes both scenes at transitions, changing packages, and removal", (t) => {
  const { db, dir } = setup(t);
  const project = createProject(db, dir, { title: "Title", topic: "A" });
  const now = Date.now();
  inventory(db, channel, [video], now - 2);
  inventory(db, channel, [{ ...video, thumbnail: "b" }], now - 1);
  inventory(db, channel, [{ ...video, thumbnail: "b", title: "New" }], now);
  assert.equal(overview(db).videos[0]?.packages.length, 3);
  const timeline = { fps: 10, totalFrames: 1000, scenes: [{ id: "s1", startFrame: 0, frames: 504 }, { id: "s2", startFrame: 498, frames: 502 }] };
  db.insert(renders).values({ id: "r", projectId: project.id, relativePath: "film.mp4", width: 1920, height: 1080,
    fps: 10, durationSeconds: 100, createdAt: now, cacheKey: "abc", config: { timeline } }).run();
  store(db, id, "retention", "2025-01-02", "2025-01-09", [{ elapsedVideoTimeRatio: 0.5, audienceWatchRatio: 1.2 }]);
  assert.throws(() => link(db, id, "missing"), /exact render/);
  link(db, id, "r");
  const mapped = retention(db, id).intervals[0]!;
  assert.deepEqual(mapped.scenes.map((s) => s.id), ["s1", "s2"]);
  assert.equal(mapped.watched, 1.2);
  inventory(db, channel, []);
  assert.deepEqual(reports(db, id, "retention"), []);
  assert.equal(day(video.published), "2025-01-01");
});

test("manual CSV preserves quoted fields, replaces a reimport and stays separate from API history", (t) => {
  const { db } = setup(t);
  const csv = '\uFEFFDate,Video ID,Unique viewers,Label\r\n2025-01-02,' + id + ',42,"A, B"\r\n';
  importCsv(db, csv);
  importCsv(db, csv);
  assert.throws(() => importCsv(db, csv.replace("01-02", "02-31")), /dates/);
  assert.throws(() => importCsv(db, csv, { video: "wrong" }), /differs/);
  store(db, id, "daily", "2025-01-02", "2025-01-02", [{ views: 5 }]);
  forget(db);
  assert.equal(reports(db, id, "daily").length, 0);
  assert.equal(reports(db, id, "csv").length, 1);
  assert.equal(reports(db, id, "csv")[0]?.rows[0]?.Label, "A, B");
});
