import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { jobs } from "../src/db/schema.ts";
import { AGENT_TOOLS } from "../src/mcp/agent-tools.ts";
import { approveMergedBaseline } from "../src/agents/baseline.ts";
import { DEFAULT_AGENTS_CONFIG } from "../src/agents/config.ts";
import { decideApproval } from "../src/agents/decide.ts";
import { Orchestrator } from "../src/agents/orchestrator.ts";
import { route } from "../src/agents/router.ts";
import { createTask, finishTask, getTask, requestApproval, transition } from "../src/agents/store.ts";
import { spec, world } from "./fixtures/agents-world.ts";

test("approved dependent reconciles after restart and emergency stop with one job", (t) => {
  const w = world(t);
  const parent = createTask(w.db, { title: "Parent", kind: "research", spec: spec() }, "cli");
  const child = createTask(w.db, { title: "Child", kind: "implement", spec: spec(), dependsOn: [parent.id] }, "chatgpt");
  const draft = createTask(w.db, { title: "Draft", kind: "research", spec: spec(), dependsOn: [parent.id] }, "cli");
  const approval = w.orchestrator.dispatchTask(child.id).approvalId!;
  w.orchestrator.sweep();
  assert.equal(w.db.select().from(jobs).all().length, 0);
  decideApproval(w.db, approval, "granted");
  assert.equal(w.orchestrator.dispatchTask(child.id).queued, false);
  transition(w.db, parent.id, "created", "queued");
  transition(w.db, parent.id, "queued", "running");
  transition(w.db, parent.id, "running", "succeeded");
  const restarted = new Orchestrator({ db: w.db, queue: w.queue, dataDir: w.dataDir, repoRoot: w.root, adapters: {} });
  restarted.emergencyStop();
  restarted.sweep();
  assert.equal(w.db.select().from(jobs).all().length, 0);
  restarted.resume();
  restarted.sweep();
  restarted.sweep();
  assert.equal(getTask(w.db, child.id)?.status, "queued");
  assert.equal(getTask(w.db, draft.id)?.status, "created");
  assert.equal(w.db.select().from(jobs).all().length, 1);
});

test("failed prerequisite and denied approval prevent queuing", (t) => {
  const w = world(t);
  const parent = createTask(w.db, { title: "Parent", kind: "research", spec: spec() }, "cli");
  const child = createTask(w.db, { title: "Child", kind: "research", spec: spec(), dependsOn: [parent.id] }, "cli");
  const denied = createTask(w.db, { title: "Denied", kind: "implement", spec: spec(), dependsOn: [parent.id] }, "chatgpt");
  decideApproval(w.db, w.orchestrator.dispatchTask(denied.id).approvalId!, "denied");
  w.orchestrator.dispatchTask(child.id);
  transition(w.db, parent.id, "created", "failed");
  w.orchestrator.sweep();
  assert.equal(getTask(w.db, child.id)?.status, "failed");
  assert.equal(w.orchestrator.dispatchTask(denied.id).queued, false);
  assert.equal(w.db.select().from(jobs).all().length, 0);
});

test("code dependency waits for owner merge confirmation and exact verification", async (t) => {
  const w = world(t);
  const parent = createTask(w.db, { title: "Parent", kind: "implement", spec: spec() }, "cli");
  const child = createTask(w.db, { title: "Child", kind: "implement", spec: spec(), dependsOn: [parent.id] }, "cli");
  const original = w.git("rev-parse", "HEAD").trim();
  writeFileSync(path.join(w.root, "feature.txt"), "approved");
  w.git("add", "feature.txt");
  w.git("commit", "-qm", "owner baseline");
  const commit = w.git("rev-parse", "HEAD").trim();
  transition(w.db, parent.id, "created", "queued");
  transition(w.db, parent.id, "queued", "running");
  finishTask(w.db, parent.id, "running", "succeeded", {
    outcome: "done", summary: "Implemented.", commit, verification: { commit, status: "passed", finishedAt: 1, checks: [] },
    filesChanged: [], artifacts: [], followUps: [],
  });
  w.orchestrator.dispatchTask(child.id);
  w.orchestrator.sweep();
  assert.equal(w.db.select().from(jobs).all().length, 0);
  await assert.rejects(approveMergedBaseline(w.db, w.root, child.id, commit), /merge approval/);
  decideApproval(w.db, requestApproval(w.db, parent.id, "merge", "Merge", "router").id, "granted");
  await assert.rejects(approveMergedBaseline(w.db, w.root, child.id, original), /inclusion/);
  await approveMergedBaseline(w.db, w.root, child.id, commit);
  w.orchestrator.sweep();
  assert.equal(getTask(w.db, child.id)?.status, "queued");
  assert.equal(w.db.select().from(jobs).all().length, 1);
  const statusTool = AGENT_TOOLS.find((entry) => entry.name === "get_task_status")!;
  const status = await statusTool.run({ db: w.db, dataDir: w.dataDir, root: w.root, planning: {} as never }, { task: child.id });
  assert.equal((status as { mergedBase: string }).mergedBase, commit);
});

test("model and effort overrides follow complexity routing and the owner cap", () => {
  const config = { ...DEFAULT_AGENTS_CONFIG, maxCodexEffort: "medium" as const, routing: [
    { kind: "implement" as const, prefer: [{ agent: "codex-cli" as const }] },
    { kind: "implement" as const, complexity: "high" as const, prefer: [{ agent: "codex-cli" as const, effort: "medium" as const }] },
  ] };
  const task = { kind: "implement" as const, complexity: "high" as const, agent: null, model: null };
  const common = { config, available: { "codex-cli": true }, paidApproved: false };
  const chosen = route({ ...common, task });
  assert.ok(chosen.ok);
  assert.equal(chosen.candidate.effort, "medium");
  const override = route({ ...common, task: { ...task, model: "test-model", effort: "low" } });
  assert.ok(override.ok);
  assert.equal(override.candidate.model, "test-model");
  assert.equal(override.candidate.effort, "low");
  assert.equal(route({ ...common, task: { ...task, effort: "high" } }).ok, false);
});

test("review preference and disabled adapters cannot promote a Claude fallback", () => {
  const task = { kind: "review" as const, complexity: "low" as const, agent: null, model: null };
  const available = { "claude-cli": true, "codex-cli": true };
  const author = { agent: "codex-cli", model: "" };
  const selected = route({ config: DEFAULT_AGENTS_CONFIG, task, available, author, paidApproved: false });
  assert.ok(selected.ok);
  assert.equal(selected.candidate.agent, "codex-cli");
  assert.equal(route({
    config: { ...DEFAULT_AGENTS_CONFIG, agents: {
      ...DEFAULT_AGENTS_CONFIG.agents,
      "codex-cli": { ...DEFAULT_AGENTS_CONFIG.agents["codex-cli"]!, enabled: false },
    } },
    task, available, author, paidApproved: false,
  }).ok, false);
});
