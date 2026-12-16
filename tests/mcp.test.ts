// The read-only MCP server: every tool through the real SDK client over HTTP, the file
// restrictions, the owner's switches, the call log and the studio API of the AI Workspace.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ROOT_DIR } from "../src/paths.ts";
import { animationInstances, animationUsages, renders, scenePlans, plannedScenes, scriptChapters, scriptVersions } from "../src/db/schema.ts";
import { PLAN_JOB } from "../src/planning/engine.ts";
import { FileAccessError, readProjectFile, searchCodebase } from "../src/mcp/files.ts";
import { startMcpServer } from "../src/mcp/server.ts";
import { getMcpSettings, recentCalls, redact, setMcpSettings } from "../src/mcp/settings.ts";
import { TOOLS, type ToolContext } from "../src/mcp/tools.ts";
import { API } from "../src/server/contract.ts";
import { buildServer } from "../src/server/server.ts";
import { createProject } from "../src/services/projects.ts";
import { inventory, store } from "../src/youtube/history.ts";
import { destroy, testApp } from "./helpers.ts";

const VIDEO = "abcdefghijk";
const OTHER = "bcdefghijkl";

async function studio(t: TestContext) {
  const context = testApp();
  t.after(() => destroy(context));
  const { app, dataDir } = context;
  const db = app.llm.db;
  const project = createProject(db, dataDir, { title: "The Shortcut", topic: "Canals" });

  const versionId = "v1";
  db.insert(scriptVersions).values({ id: versionId, projectId: project.id, version: 1, title: "Shortcut", summary: "A canal.", status: "approved", provider: "x", model: "m", wordCount: 300, createdAt: 1 }).run();
  db.insert(scriptChapters).values([
    { id: "c1", versionId, position: 0, title: "Opening", paragraphs: [{ text: "Ships once sailed around Africa. ".repeat(20), facts: ["f1"] }], facts: [{}], notes: "", wordCount: 120 },
    { id: "c2", versionId, position: 1, title: "The cut", paragraphs: [{ text: "Then a canal was dug.", facts: [] }], facts: [], notes: "", wordCount: 5 },
  ]).run();

  const job = app.queue.enqueue(PLAN_JOB, { projectId: project.id });
  db.insert(scenePlans).values({ id: "plan1", projectId: project.id, versionId, jobId: job.id, voice: { id: "af_heart", speed: 1 }, createdAt: 2 }).run();
  const scene = (key: string, seconds: number, template: string) => ({
    chapter: "Opening", title: "Scene " + key, transition: "fade", sentences: ["One."], visual: { template }, source: "animation", searched: true, seconds, candidates: [],
  });
  db.insert(plannedScenes).values([
    { id: "s1", planId: "plan1", position: 0, key: "c1-s1", data: scene("c1-s1", 5, "title") },
    { id: "s2", planId: "plan1", position: 1, key: "c1-s2", data: scene("c1-s2", 7.5, "map") },
  ]).run();

  db.insert(renders).values({
    id: "r1", projectId: project.id, cacheKey: "k", relativePath: "projects/x/renders/a.mp4", durationSeconds: 100, width: 1920, height: 1080, fps: 30, createdAt: 3,
    config: { timeline: {}, quality: [{ level: "warning", area: "visual", message: "Scenes much longer than 4 to 10 seconds: c1-s2" }] },
  }).run();

  const instance = (id: string, review: "approved" | "needs_review" | "rejected") => ({
    id, contentHash: id, templateId: "map", templateVersion: 1, templateFingerprint: "f", spec: {}, description: "A map " + id, tags: [], renderStatus: "succeeded" as const, reviewStatus: review, createdAt: 1, updatedAt: 1,
  });
  db.insert(animationInstances).values([instance("a1", "approved"), instance("a2", "rejected")]).run();
  db.insert(animationUsages).values({ instanceId: "a1", projectId: project.id, sceneKey: "c1-s2", firstUsedAt: 1, lastUsedAt: 1 }).run();

  inventory(db, { id: "UCchannel", title: "Test channel" }, [
    { id: VIDEO, title: "Cloud video", published: "2026-12-01T10:00:00Z", seconds: 600, thumbnail: "a" },
    { id: OTHER, title: "Canal video", published: "2026-12-05T10:00:00Z", seconds: 900, thumbnail: "b" },
  ]);
  const row = (views: number, pct: number) => ({ views, estimatedMinutesWatched: views * 3, averageViewDuration: 180, averageViewPercentage: pct, subscribersGained: 2, subscribersLost: 1 });
  store(db, "", "total", "2026-04-01", "2026-12-14", [row(300, 40)]);
  store(db, "", "daily", "2026-12-01", "2026-12-03", [{ day: "2026-12-01", ...row(10, 30) }, { day: "2026-12-02", ...row(20, 30) }, { day: "2026-12-03", ...row(30, 30) }]);
  store(db, "", "recentTraffic", "2026-11-17", "2026-12-14", [{ insightTrafficSourceType: "SUBSCRIBER", views: 90, estimatedMinutesWatched: 10 }]);
  store(db, VIDEO, "total", "2026-12-01", "2026-12-14", [row(120, 38)]);
  store(db, OTHER, "total", "2026-12-05", "2026-12-14", [row(80, 45)]);
  store(db, VIDEO, "age7", "2026-12-02", "2026-12-08", [row(50, 36)]);
  store(db, OTHER, "age7", "2026-12-06", "2026-12-12", [row(70, 47)]);
  store(db, VIDEO, "traffic", "2026-12-01", "2026-12-14", [{ day: "2026-12-01", insightTrafficSourceType: "YT_SEARCH", views: 9 }, { day: "2026-12-02", insightTrafficSourceType: "YT_SEARCH", views: 6 }]);
  store(db, VIDEO, "retention", "2026-12-01", "2026-12-14", [0, 0.25, 0.5, 0.75, 0.99].map((r, i) => ({ elapsedVideoTimeRatio: r, audienceWatchRatio: 1 - i * 0.2, relativeRetentionPerformance: 0.5 })));

  const ctx: ToolContext = { db, dataDir, root: path.resolve(ROOT_DIR), planning: app.planning };
  return { ...context, ctx, db, project };
}

async function connect(ctx: ToolContext, t: TestContext, maxAnswerBytes?: number) {
  const server = await startMcpServer(ctx, { port: 0, maxAnswerBytes });
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(server.url)));
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    return { error: result.isError === true, text: result.content[0]!.text, json: (): any => JSON.parse(result.content[0]!.text) };
  };
  return { server, client, call };
}

const ORIGINAL = [
  "compare_videos", "get_animation_inventory", "get_audience_retention", "get_channel_analytics", "get_development_tasks", "get_production_costs",
  "get_project_overview", "get_recent_changes", "get_scene_timeline", "get_video_analytics", "get_video_quality_report", "get_video_script",
  "read_project_file", "search_codebase",
];

test("the fourteen original tools are unchanged and read-only; agent tools are added beside them", async (t) => {
  const { ctx } = await studio(t);
  const { client } = await connect(ctx, t);
  const { tools } = await client.listTools();
  const names = tools.map((x) => x.name);
  for (const name of ORIGINAL) assert.ok(names.includes(name), name);
  const original = tools.filter((x) => ORIGINAL.includes(x.name));
  assert.equal(original.length, 14);
  assert.ok(original.every((x) => x.annotations?.readOnlyHint === true && x.annotations.destructiveHint === false && x.annotations.idempotentHint === true));
  assert.equal(tools.length, 27);
  assert.equal(TOOLS.length, 27);
});

test("project, script, scene, cost and quality tools read the saved studio data", async (t) => {
  const { ctx, project } = await studio(t);
  const { call } = await connect(ctx, t);

  const overview = (await call("get_project_overview")).json();
  assert.equal(overview.projects[0].title, "The Shortcut");
  assert.equal(overview.youtube.channel, "Test channel");
  const one = (await call("get_project_overview", { project: "shortcut" })).json();
  assert.equal(one.script.status, "approved");
  assert.equal(one.plan.scenes, 2);
  assert.equal(one.render.seconds, 100);
  assert.match((await call("get_project_overview", { project: "nothing" })).text, /Unknown documentary/);

  const outline = (await call("get_video_script", { project: project.id })).json();
  assert.equal(outline.approved, true);
  assert.equal(outline.chapters.length, 2);
  assert.ok(outline.chapters[0].opening.length <= 140);
  const chapter = (await call("get_video_script", { project: project.id, chapter: 1, maxChars: 500 })).json();
  assert.equal(chapter.truncated, true);
  assert.ok(chapter.text.length <= 501);
  assert.equal((await call("get_video_script", { project: project.id, chapter: 9 })).error, true);

  const timeline = (await call("get_scene_timeline", { project: project.id })).json();
  assert.equal(timeline.totalSeconds, 12.5);
  assert.deepEqual(timeline.rows[1].slice(0, 5), [2, "c1-s2", 5, 7.5, "map"]);

  const animations = (await call("get_animation_inventory")).json();
  assert.deepEqual(animations.byTemplate.map, { instances: 2, approved: 1, needsReview: 0, rejected: 1, uses: 1 });
  assert.equal((await call("get_animation_inventory", { review: "rejected" })).json().instances.length, 1);

  const costs = (await call("get_production_costs")).json();
  assert.equal(costs.month.spentUsd, 0);
  assert.ok(costs.month.limitUsd > 0);
  assert.equal((await call("get_production_costs", { project: project.id })).json().projects[0].title, "The Shortcut");

  const quality = (await call("get_video_quality_report", { project: project.id })).json();
  assert.equal(quality.counts.warning, 1);
  assert.match(quality.findings[0].message, /c1-s2/);
});

test("analytics tools use saved reports and say when data is unavailable", async (t) => {
  const { ctx } = await studio(t);
  const { call } = await connect(ctx, t);

  const channel = (await call("get_channel_analytics", { days: 2 })).json();
  assert.equal(channel.lifetime.views, 300);
  assert.equal(channel.recent.views, 50);
  assert.equal(channel.recent.subsNet, 2);
  assert.equal(channel.videos.length, 2);
  assert.equal(channel.trafficSources[0].source, "SUBSCRIBER");

  const video = (await call("get_video_analytics", { video: VIDEO })).json();
  assert.equal(video.title, "Cloud video");
  assert.equal(video.firstDays.day7.views, 50);
  assert.equal(video.firstDays.day28, null);
  assert.deepEqual(video.trafficSources, [{ name: "YT_SEARCH", views: 15 }]);
  assert.equal(video.reach.state, "unavailable");
  assert.match(video.reach.reason, /youtube sync/);
  assert.deepEqual(video.reach.daily, []);
  assert.match((await call("get_video_analytics", { video: "zzzzzzzzzzz" })).text, /Unknown video/);
  assert.equal((await call("get_video_analytics", { video: "short" })).error, true);

  const compared = (await call("compare_videos", { videos: [VIDEO, OTHER] })).json();
  assert.equal(compared.videos[1].vsFirst.first7Views, 20);
  assert.equal(compared.videos[1].vsFirst.lifetimeViews, -40);
  assert.equal((await call("compare_videos", { videos: [VIDEO] })).error, true);

  // Without a linked render the curve is still given, reduced to buckets.
  const curve = (await call("get_audience_retention", { video: VIDEO, buckets: 5 })).json();
  assert.equal(curve.available, true);
  assert.equal(curve.sceneLinks, false);
  assert.equal(curve.buckets.length, 5);
  assert.equal(curve.buckets[0].watched, 1);
  const none = (await call("get_audience_retention", { video: OTHER })).json();
  assert.equal(none.available, false);
});

test("analytics tools refuse politely when no channel is connected", async (t) => {
  const context = testApp();
  t.after(() => destroy(context));
  const ctx: ToolContext = { db: context.app.llm.db, dataDir: context.dataDir, root: path.resolve(ROOT_DIR), planning: context.app.planning };
  const { call } = await connect(ctx, t);
  for (const [name, args] of [["get_channel_analytics", {}], ["get_video_analytics", { video: VIDEO }], ["get_audience_retention", { video: VIDEO }]] as const) {
    const answer = await call(name, args);
    assert.equal(answer.error, true, name);
    assert.match(answer.text, /youtube auth/);
  }
  assert.equal((await call("get_project_overview")).json().youtube.connected, false);
});

test("development tools read the repository's documents and git", async (t) => {
  const { ctx } = await studio(t);
  const { call } = await connect(ctx, t);

  const tasks = (await call("get_development_tasks", { status: "all" })).json();
  assert.ok(tasks.count > 3);
  assert.ok(tasks.tasks.some((x: { done: boolean }) => x.done) && tasks.tasks.some((x: { done: boolean }) => !x.done));
  assert.ok(tasks.milestones.length >= 4);

  const changes = (await call("get_recent_changes", { commits: 3 })).json();
  assert.ok(changes.commits.length >= 1 || changes.available === false);
  assert.ok(!JSON.stringify(changes).includes(".env"));

  const hits = (await call("search_codebase", { query: "documentaryCost", folder: "src/planning" })).json();
  assert.ok(hits.hits.every((h: { path: string }) => h.path.startsWith("src/planning/")));
  assert.ok(hits.shown >= 1 && hits.shown <= 20);
  const file = (await call("read_project_file", { path: "src/planning/cost.ts", lines: 3 })).json();
  assert.equal(file.to, 3);
  assert.equal(file.truncated, true);
});

test("files outside the allowed folders, secrets and links out of the repository are refused", (t: TestContext) => {
  const root = mkdtempSync(path.join(tmpdir(), "mcp-root-"));
  const outside = mkdtempSync(path.join(tmpdir(), "mcp-out-"));
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  mkdirSync(path.join(root, "src"));
  mkdirSync(path.join(root, "documentary-data"));
  writeFileSync(path.join(root, "src", "a.ts"), "const key = 'sk-abcdefghijklmnop1234';\nexport const ok = 1;\n");
  writeFileSync(path.join(root, "src", "token.json"), "{}");
  writeFileSync(path.join(root, "src", "photo.png"), "x");
  writeFileSync(path.join(root, ".env"), "SECRET=1");
  writeFileSync(path.join(root, "secrets.json"), "{}");
  writeFileSync(path.join(root, "documentary-data", "secrets.json"), "{}");
  writeFileSync(path.join(outside, "stolen.ts"), "export const stolen = 1;");
  symlinkSync(path.join(outside, "stolen.ts"), path.join(root, "src", "link.ts"));

  assert.ok(readProjectFile(root, "src/a.ts").text.includes("[redacted]"));
  assert.ok(!readProjectFile(root, "src/a.ts").text.includes("sk-abcdefgh"));
  for (const bad of ["../x", "/etc/passwd", "src/../../etc/passwd", ".env", "secrets.json", "documentary-data/secrets.json", "src/token.json", "src/photo.png", "src/link.ts", "src/missing.ts", "src", "..\\x", ""]) {
    assert.throws(() => readProjectFile(root, bad), FileAccessError, bad);
  }
  const found = searchCodebase(root, "stolen");
  assert.equal(found.matches, 0, "links are not followed");
  assert.equal(searchCodebase(root, "export").matches, 1);
  assert.throws(() => searchCodebase(root, "(", { regex: true }), FileAccessError);
  assert.throws(() => searchCodebase(root, "x", { folder: "documentary-data" }), FileAccessError);
});

test("switches apply to the next request and every call is logged without secrets", async (t) => {
  const { ctx, db } = await studio(t);
  const { client, call } = await connect(ctx, t);

  await call("search_codebase", { query: "sk-abcdefghijklmnop1234 AIzaSyA-abcdefghijklmnopqrstuv" });
  await call("get_project_overview", { project: "nothing" });
  let [failed, ok] = recentCalls(db, 2);
  assert.equal(failed!.status, "error");
  assert.equal(ok!.status, "ok");
  assert.ok(!ok!.args.includes("sk-abcdefgh") && !ok!.args.includes("AIzaSy"));
  assert.ok(ok!.bytes > 0);

  setMcpSettings(db, { disabledTools: ["get_production_costs"] });
  const names = (await client.listTools()).tools.map((x) => x.name);
  assert.equal(names.length, 26);
  assert.ok(!names.includes("get_production_costs"));
  const refused = await call("get_production_costs").catch((error: Error) => ({ text: error.message }));
  assert.match(refused.text, /not found|Unknown|disabled/i);
  assert.equal(recentCalls(db, 1)[0]!.status, "disabled");

  setMcpSettings(db, { enabled: false });
  assert.equal((await client.listTools()).tools.length, 0);
  setMcpSettings(db, { enabled: true, disabledTools: [] });
  assert.equal((await client.listTools()).tools.length, 27);
  assert.equal(redact("Bearer abcdefghijklmnopqrst"), "[redacted]");
});

test("an answer that is too large is refused instead of filling the assistant's context", async (t) => {
  const { ctx, project } = await studio(t);
  const { call } = await connect(ctx, t, 300);
  const answer = await call("get_video_script", { project: project.id, chapter: 1, maxChars: 5_000 });
  assert.equal(answer.error, true);
  assert.match(answer.text, /too large/);
});

test("the server answers only local requests and only on the MCP path", async (t) => {
  const { ctx } = await studio(t);
  const { server } = await connect(ctx, t);
  const ask = (headers: Record<string, string>, pathname = "/mcp") => new Promise<number>((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port: server.port, path: pathname, method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers } },
      (response) => { response.resume(); resolve(response.statusCode!); });
    request.on("error", reject);
    request.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }));
  });
  assert.equal(await ask({ host: "evil.example.com" }), 403);
  assert.equal(await ask({ origin: "https://evil.example.com" }), 403);
  assert.equal(await ask({}, "/other"), 404);
  assert.equal(await ask({}), 200);
  assert.equal((await fetch(`http://127.0.0.1:${server.port}/healthz`)).status, 200);
  await assert.rejects(startMcpServer(ctx, { host: "0.0.0.0", port: 0 }), /loopback/);
});

test("the AI Workspace API shows the state, changes switches, exports context and clears the log", async (t) => {
  const { ctx, db, app } = await studio(t);
  const web = buildServer(app);
  t.after(() => web.close());
  const { call } = await connect(ctx, t);
  await call("get_project_overview");

  const state = (await web.inject({ url: API + "/ai" })).json();
  assert.equal(state.enabled, true);
  assert.equal(state.tools.length, 27);
  assert.match(state.commands.tunnel, /--mcp\.server-url url=http:\/\/127\.0\.0\.1:\d+\/mcp .*--health\.listen-addr 127\.0\.0\.1:8788$/);
  assert.equal(state.tunnel.port, 8788);
  assert.ok(!state.commands.tunnel.includes("tunnel_"), "no tunnel id is stored in the repository");
  assert.equal(state.calls[0].tool, "get_project_overview");
  assert.equal(state.tools.find((x: { name: string }) => x.name === "get_project_overview").calls, 1);

  assert.equal((await web.inject({ method: "PUT", url: API + "/ai/tools/search_codebase", payload: { enabled: false } })).statusCode, 200);
  assert.deepEqual(getMcpSettings(db).disabledTools, ["search_codebase"]);
  assert.equal((await web.inject({ method: "PUT", url: API + "/ai/tools/nope", payload: { enabled: false } })).statusCode, 404);
  assert.equal((await web.inject({ method: "PUT", url: API + "/ai/settings", payload: { disabledTools: ["nope"] } })).statusCode, 400);
  await web.inject({ method: "PUT", url: API + "/ai/tools/search_codebase", payload: { enabled: true } });
  assert.deepEqual(getMcpSettings(db).disabledTools, []);

  const exported = await web.inject({ url: API + "/ai/export?kind=development" });
  assert.match(exported.headers["content-type"] as string, /markdown/);
  assert.match(exported.body, /get_development_tasks/);
  assert.equal((await web.inject({ url: API + "/ai/export?kind=secrets" })).statusCode, 400);

  await web.inject({ method: "DELETE", url: API + "/ai/calls" });
  assert.equal(recentCalls(db).length, 0);
});
