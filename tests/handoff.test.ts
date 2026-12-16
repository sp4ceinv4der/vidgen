import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { renameSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { HANDOFF_NOTE, saveArtifact } from "../src/agents/artifacts.ts";
import { DEFAULT_AGENTS_CONFIG } from "../src/agents/config.ts";
import { decideApproval } from "../src/agents/decide.ts";
import { importHandoff, previewHandoff } from "../src/agents/handoff.ts";
import { taskResult } from "../src/agents/protocol.ts";
import { reportSchemaFor } from "../src/agents/report.ts";
import { route } from "../src/agents/router.ts";
import { dispatch } from "../src/agents/requests.ts";
import { createTask, finishTask, getTask, transition } from "../src/agents/store.ts";
import { agentArtifacts, aiCalls, generations, projects, renders, settings } from "../src/db/schema.ts";
import { Worker } from "../src/jobs/worker.ts";
import { TOOLS } from "../src/mcp/tools.ts";
import { ROOT_DIR } from "../src/paths.ts";
import { IMPORT_PLAN_JOB, latestPlan, planningHandlers } from "../src/planning/engine.ts";
import { stagedPlanKey, validateHandoff, type Handoff } from "../src/planning/handoff.ts";
import { plannedScript } from "../src/planning/produce.ts";
import { PRODUCTION_JOB } from "../src/production/pipeline.ts";
import { saveEdit, versionsOf } from "../src/scriptwriting/editing.ts";
import { API } from "../src/server/contract.ts";
import { buildServer } from "../src/server/server.ts";
import { createProject } from "../src/services/projects.ts";
import { finished, spec, until, world } from "./fixtures/agents-world.ts";
import { destroy, testApp } from "./helpers.ts";

const scene = {
  title: "Counting", text: "First we see 2 dots. Now there are 4.", facts: ["f1"], transition: "fade",
  visual: { template: "bars", heading: "Dots", unit: "dots", bars: [{ label: "First", value: 2, cue: 0 }, { label: "Now", value: 4, cue: 1 }] },
} satisfies Handoff["chapters"][number]["scenes"][number];
const sample: Handoff = {
  version: 1, title: "Dots", topic: "Counting", summary: "An example.",
  facts: [{ id: "f1", kind: "fact", statement: "The last frame shows four dots.", source: "Test fixture" }],
  chapters: [{ title: "Before", scenes: [scene] }, { title: "After", scenes: [
    { title: "End", text: "The end.", facts: [], transition: "dip", visual: { template: "title", title: "Done" } },
  ] }],
};

test("video report in a detached worktree yields a validated artifact only after dispatch approval", async (t) => {
  const w = world(t, { "codex-cli": { handoff: sample } });
  const task = createTask(w.db, { kind: "video", agent: "codex-cli", title: "Dots", spec: spec("Prepare a handoff") }, "chatgpt");
  const request = dispatch(w.db, w.queue, task.id, "chatgpt");
  assert.equal(request.state, "approval_required");
  assert.equal(w.queue.list().length, 0);
  decideApproval(w.db, request.approvalId, "granted");
  dispatch(w.db, w.queue, task.id, "chatgpt");
  assert.ok(await until(w, finished(w, task.id)));
  const done = getTask(w.db, task.id)!;
  assert.equal(done.status, "succeeded", done.error ?? "");
  assert.equal(done.branch, null);
  const result = taskResult.parse(done.result);
  assert.equal("handoff" in (done.result as object), false);
  assert.equal(result.artifacts.length, 1);
  assert.deepEqual(previewHandoff(w.db, w.dataDir, result.artifacts[0]!.id).handoff, sample);
  assert.deepEqual(w.db.select().from(projects).all(), []);
});

test("strict video-only schema and planner checks reject unsafe or inconsistent proposals", () => {
  const report = { outcome: "done", summary: "Ready", handoff: sample };
  assert.doesNotThrow(() => z.toJSONSchema(reportSchemaFor("video"), { io: "input" }));
  assert.ok("handoff" in reportSchemaFor("video").parse(report));
  assert.ok(!("handoff" in reportSchemaFor("research").parse(report)));
  for (const bad of [
    { ...sample, version: 2 }, { ...sample, projectId: "existing" }, { ...sample, approved: true },
    { ...sample, chapters: [] }, { ...sample, facts: [] }, { ...sample, facts: [...sample.facts, ...sample.facts] },
    ...[{ text: " " }, { visual: { ...scene.visual, file: "../outside" } },
      { visual: { template: "clip", source: "media/example.mp4" } }, { ai: { prompt: "paid" } },
      { visual: { ...scene.visual, bars: [...scene.visual.bars, { label: "More", value: 9, cue: 1 }] } },
      { visual: { ...scene.visual, bars: [...scene.visual.bars, { label: "More", value: 4, cue: 2 }] } },
    ].map((patch) => ({ ...sample, chapters: [{ title: "One", scenes: [{ ...scene, ...patch }] }] })),
  ]) assert.throws(() => validateHandoff(bad));
});

function studio(t: TestContext) {
  const context = testApp();
  const { app, dataDir } = context;
  const { db, scripts, planning } = app;
  const server = buildServer({ dataDir, scripts, planning });
  t.after(async () => { await server.close(); destroy(context); });
  const submit = (input: unknown = sample) => {
    const task = createTask(db, { kind: "video", title: "Dots", spec: spec() }, "cli");
    transition(db, task.id, "created", "queued");
    transition(db, task.id, "queued", "running", { billing: "subscription" });
    const ref = saveArtifact(db, dataDir, task.id, "file", JSON.stringify(input), HANDOFF_NOTE);
    finishTask(db, task.id, "running", "succeeded", taskResult.parse({ outcome: "done", summary: "Ready", artifacts: [ref] }));
    return ref.id;
  };
  const artifact = submit();
  const { sha256 } = previewHandoff(db, dataDir, artifact);
  const load = () => importHandoff(db, dataDir, artifact, sha256);
  const post = (projectId: string, route: string, payload: object = {}, origin = "http://localhost") =>
    server.inject({ method: "POST", url: `${API}/projects/${projectId}/${route}`, headers: { host: "localhost", origin }, payload });
  const read = (tool: string, project: string) => TOOLS.find((x) => x.name === tool)!.run({ db, dataDir, planning, root: ROOT_DIR }, { project });
  return { ...context, db, server, artifact, load, submit, post, read };
}

test("owner must approve the exact artifact, no file paths, substitutions or schema bypass", (t) => {
  const { db, dataDir, artifact, load, submit } = studio(t);
  assert.throws(() => previewHandoff(db, dataDir, "../outside"));
  assert.throws(() => previewHandoff(db, dataDir, submit({ ...sample, slug: "existing" })));
  assert.throws(() => importHandoff(db, dataDir, artifact, "wrong"), /SHA-256/);
  const row = db.select().from(agentArtifacts).where(eq(agentArtifacts.id, artifact)).get()!;
  const file = path.join(dataDir, row.path);
  const original = JSON.stringify(sample);
  writeFileSync(file, original.replace("Dots", "Cats"));
  assert.throws(load, /digest/);
  writeFileSync(file, original);
  renameSync(file, file + ".moved");
  symlinkSync(file + ".moved", file);
  assert.throws(load, /Invalid artifact file/);
  db.update(agentArtifacts).set({ path: "../outside" }).where(eq(agentArtifacts.id, artifact)).run();
  assert.throws(load, /Unsafe artifact path/);
  assert.equal(db.select().from(projects).all().length, 0);
});

test("new draft, approval, persistent plan, recovery and production queue preserve existing projects", async (t) => {
  const { db, dataDir, app, load, post, read, submit, tts, renderer } = studio(t);
  const existing = createProject(db, dataDir, { title: sample.title, topic: "Existing" });
  const { projectId, sha256 } = load();
  assert.notEqual(projectId, existing.id);
  assert.throws(load, /already imported/);
  assert.throws(() => importHandoff(db, dataDir, submit(), sha256), /already imported/);
  assert.equal(versionsOf(db, projectId)[0]!.status, "draft");
  assert.equal((await post(projectId, "produce")).statusCode, 400);
  const approve = { version: 1, acknowledged: true };
  assert.equal((await post(projectId, "script/approve", approve, "https://example.org")).statusCode, 403);
  assert.equal((await post(projectId, "script/approve", { version: 1 })).statusCode, 400);
  assert.deepEqual(app.queue.list(), []);
  assert.equal(latestPlan(app.planning, projectId), undefined);
  for (let i = 0; i < 2; i++) assert.equal((await post(projectId, "script/approve", approve)).statusCode, 200);
  assert.equal(app.queue.list().length, 1);
  const plan = latestPlan(app.planning, projectId)!;
  assert.equal(plan.job.type, IMPORT_PLAN_JOB);
  assert.equal(plan.job.status, "queued");
  assert.throws(() => plannedScript(app.planning, projectId), /not finished/);
  const handlers = planningHandlers(app.planning);
  const worker = new Worker(app.queue, handlers);
  await worker.runOnce();
  const done = latestPlan(app.planning, projectId)!;
  assert.equal(done.job.status, "succeeded", done.job.lastError ?? "");
  assert.ok(app.queue.reopen(plan.jobId));
  await worker.runOnce();
  const script = plannedScript(app.planning, projectId);
  assert.deepEqual(script.scenes.map((s) => s.id), ["c1-s1", "c2-s1", "closing"]);
  assert.equal(script.scenes[0]!.narration.join(" "), scene.text);
  assert.equal(script.sources.length, 0);
  assert.match(script.unverified.join(" "), /No sources/);
  const response = await post(projectId, "produce");
  assert.equal(response.statusCode, 200, response.body);
  const jobId = response.json().jobId;
  assert.equal(app.queue.get(jobId)?.type, PRODUCTION_JOB);
  const overview = await read("get_project_overview", projectId) as { production: unknown };
  assert.deepEqual(overview.production, { jobId, status: "queued" });
  assert.equal(tts.calls + renderer.calls, 0);
  assert.equal(db.select().from(aiCalls).all().length + db.select().from(generations).all().length, 0);
  assert.equal(db.select().from(renders).all().length, 0);
  // Stand in only for the completed render record. Never run the production worker here.
  db.insert(renders).values({
    id: "fixture", projectId, cacheKey: "fixture", relativePath: "projects/fixture/renders/test.mp4",
    durationSeconds: 12, width: 320, height: 180, fps: 10, createdAt: Date.now(), config: { quality: [] },
  }).run();
  assert.equal((await read("get_video_quality_report", projectId) as { render: string }).render, "fixture");
  assert.equal(db.select().from(projects).all().length, 2);
  assert.deepEqual(db.select().from(projects).where(eq(projects.id, existing.id)).get(), existing);
});

test("editing the draft invalidates its staged plan", async (t) => {
  const { app, load, post } = studio(t);
  const { projectId } = load();
  saveEdit(app.llm, projectId, { version: 1, title: "Changed", chapters: [
    { from: 0, title: "Changed", paragraphs: [{ text: "New text.", facts: [] }] },
  ] });
  assert.equal((await post(projectId, "script/approve", { version: 1, acknowledged: true })).statusCode, 400);
  assert.equal((await post(projectId, "script/approve", { version: 2, acknowledged: true })).statusCode, 200);
  assert.deepEqual(app.queue.list(), []);
  assert.throws(() => plannedScript(app.planning, projectId), /Plan them again/);
});

test("video routing excludes paid adapters even with a paid fallback grant", () => {
  const config = structuredClone(DEFAULT_AGENTS_CONFIG);
  config.agents["openai-api"]!.enabled = true;
  const decision = route({
    config, task: { kind: "video", agent: "openai-api", model: null, complexity: "medium" },
    available: { "openai-api": true }, paidApproved: true,
  });
  assert.equal(decision.ok, false);
});

test("CLI preview and explicit import use the same database, project deletion clears staging", async (t) => {
  const { db, artifact, server, dataDir, app, load } = studio(t);
  const cli = (...args: string[]) => JSON.parse(execFileSync(process.execPath, ["src/cli.ts", "agents", ...args], {
    cwd: ROOT_DIR, encoding: "utf8", env: { DOCUMENTARY_DATA_DIR: dataDir }, stdio: "pipe",
  }));
  const preview = cli("preview-handoff", artifact);
  assert.deepEqual(preview.handoff, sample);
  assert.throws(() => cli("import-handoff", artifact), /--approve/);
  const draft = cli("import-handoff", artifact, "--approve", preview.sha256);
  const status = await TOOLS.find((tool) => tool.name === "get_task_status")!.run(
    { db, dataDir, root: ROOT_DIR, planning: app.planning }, { task: preview.taskId },
  ) as { log: string[] };
  assert.ok(status.log.includes(`owner: handoff_imported ${draft.projectId}`));
  const response = await server.inject({ method: "DELETE", url: `${API}/projects/${draft.projectId}`, headers: { host: "localhost" } });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(db.select().from(settings).where(eq(settings.key, stagedPlanKey(draft.versionId))).get(), undefined);
  assert.throws(load, /already imported/);
});

test("a substituted plan cannot run after approval or fall back to model planning", async (t) => {
  const { db, app, post, load } = studio(t);
  const { projectId, versionId } = load();
  assert.equal((await post(projectId, "script/approve", { version: 1, acknowledged: true })).statusCode, 200);
  db.update(settings).set({ value: { ...sample, summary: "Substituted" } }).where(eq(settings.key, stagedPlanKey(versionId))).run();
  await new Worker(app.queue, planningHandlers(app.planning)).runOnce();
  const plan = latestPlan(app.planning, projectId)!;
  assert.equal(plan.job.status, "failed");
  assert.equal(plan.scenes.length, 0);
  assert.equal(db.select().from(aiCalls).all().length, 0);
  assert.throws(() => plannedScript(app.planning, projectId), /not finished/);
});
