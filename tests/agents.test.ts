// Agent task protocol: validation, dependencies, state machine, revision limits, approvals that only the
// UI module can grant, usage provenance, persistence across a reopened database.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { openDatabase } from "../src/db/client.ts";
import { ROOT_DIR } from "../src/paths.ts";
import { DEFAULT_AGENTS_CONFIG, getAgentsConfig } from "../src/agents/config.ts";
import { setAgentsConfig } from "../src/agents/config-write.ts";
import { decideApproval } from "../src/agents/decide.ts";
import { agentsConfig, createTaskInput, taskResult } from "../src/agents/protocol.ts";
import {
  createTask, finishTask, getTask, isApproved, readiness, recordUsage, requestApproval, requestRevision,
  summarizeTask, TaskError, transition, usageReport,
} from "../src/agents/store.ts";
import { destroy, testApp } from "./helpers.ts";

const spec = { goal: "Fix add()", acceptance: ["add(1,2) is 3"], files: ["src/a.ts"] };

function setup(t: { after: (fn: () => void) => void }) {
  const context = testApp();
  t.after(() => destroy(context));
  return { db: context.app.llm.db, dataDir: context.dataDir };
}

test("protocol rejects unsafe paths, oversized text and bad kinds", () => {
  for (const files of [["/etc/passwd"], ["../x"], ["a\\b"], ["C:/x"], ["a/../../b"]]) {
    assert.equal(createTaskInput.safeParse({ title: "t", kind: "implement", spec: { goal: "g", files } }).success, false, files[0]);
  }
  assert.equal(createTaskInput.safeParse({ title: "t", kind: "implement", spec: { goal: "x".repeat(2_001) } }).success, false);
  assert.equal(createTaskInput.safeParse({ title: "t", kind: "deploy", spec: { goal: "g" } }).success, false);
  const ok = createTaskInput.parse({ title: "t", kind: "implement", spec: { goal: "g" } });
  assert.equal(ok.spec.limits.contextTokens, 8_000);
  assert.equal(taskResult.safeParse({ outcome: "done", summary: "x".repeat(1_501) }).success, false);
});

test("defaults: two workers, paid fallback impossible, only this repository, no paid adapter on", (t) => {
  const { db } = setup(t);
  const config = getAgentsConfig(db);
  assert.equal(config.maxConcurrency, 2);
  assert.deepEqual(config.repos, ["."]);
  assert.equal(config.allowPaidFallback, false);
  assert.equal(config.dailyPaidLimitUsd, 0);
  for (const id of ["anthropic-api", "openai-api", "gemini-api"] as const) assert.equal(config.agents[id]?.enabled, false);
  assert.equal(agentsConfig.safeParse({ ...DEFAULT_AGENTS_CONFIG, allowPaidFallback: true }).success, false);
  assert.equal(agentsConfig.safeParse({ ...DEFAULT_AGENTS_CONFIG, maxConcurrency: 5 }).success, false);
  assert.throws(() => setAgentsConfig(db, { maxConcurrency: 9 }));
  assert.equal(setAgentsConfig(db, { maxConcurrency: 1 }).maxConcurrency, 1);
});

test("tasks persist with dependencies and report readiness", (t) => {
  const { db } = setup(t);
  const a = createTask(db, { title: "impl", kind: "implement", spec }, "chatgpt");
  const review = createTask(db, { title: "review", kind: "review", reviewOf: a.id, spec: { goal: "Review the diff" } }, "chatgpt");
  assert.equal(review.reviewOf, a.id);
  assert.equal(readiness(db, review.id), "waiting");
  transition(db, a.id, "created", "queued");
  transition(db, a.id, "queued", "running");
  finishTask(db, a.id, "running", "succeeded", { outcome: "done", summary: "Fixed.", filesChanged: ["src/a.ts"], artifacts: [], followUps: [] });
  assert.equal(readiness(db, review.id), "ready");
  assert.equal(summarizeTask(db, getTask(db, a.id)!).summary, "Fixed.");
  assert.throws(() => createTask(db, { title: "x", kind: "implement", spec, dependsOn: ["nope"] }, "ui"), TaskError);
  assert.throws(() => createTask(db, { title: "x", kind: "review", spec }, "ui"), /reviewOf/);
  assert.throws(() => createTask(db, { title: "x", kind: "implement", spec, reviewOf: a.id }, "ui"), /reviewOf/);
});

test("a failed dependency blocks its dependants", (t) => {
  const { db } = setup(t);
  const a = createTask(db, { title: "a", kind: "implement", spec }, "ui");
  const b = createTask(db, { title: "b", kind: "implement", spec, dependsOn: [a.id] }, "ui");
  transition(db, a.id, "created", "cancelled");
  assert.equal(readiness(db, b.id), "blocked");
});

test("state machine: illegal moves throw, stale moves return nothing, terminal states stay final", (t) => {
  const { db } = setup(t);
  const a = createTask(db, { title: "a", kind: "research", spec }, "cli");
  assert.throws(() => transition(db, a.id, "created", "succeeded"), TaskError);
  assert.ok(transition(db, a.id, "created", "queued"));
  assert.equal(transition(db, a.id, "created", "queued"), undefined);
  transition(db, a.id, "queued", "cancelled");
  assert.throws(() => transition(db, a.id, "cancelled", "queued"), TaskError);
});

test("idempotency key returns the same task", (t) => {
  const { db } = setup(t);
  const one = createTask(db, { title: "a", kind: "research", spec, idempotencyKey: "k1" }, "chatgpt");
  const two = createTask(db, { title: "a", kind: "research", spec, idempotencyKey: "k1" }, "chatgpt");
  assert.equal(one.id, two.id);
});

test("a pinned agent must be enabled", (t) => {
  const { db } = setup(t);
  assert.throws(() => createTask(db, { title: "a", kind: "implement", spec, agent: "openai-api" }, "chatgpt"), /not enabled/);
});

test("revisions chain, carry the feedback and stop at the iteration limit", (t) => {
  const { db } = setup(t);
  const a = createTask(db, { title: "impl", kind: "implement", spec }, "chatgpt");
  assert.throws(() => requestRevision(db, a.id, "fix", "chatgpt"), /finished/);
  transition(db, a.id, "created", "queued"); transition(db, a.id, "queued", "running");
  finishTask(db, a.id, "running", "succeeded", { outcome: "done", summary: "v1", filesChanged: [], artifacts: [], followUps: [] });
  const r = requestRevision(db, a.id, "Handle negative numbers", "chatgpt");
  assert.equal(r.iteration, 2);
  assert.equal(r.parentId, a.id);
  assert.match((r.spec as { notes: string }).notes, /negative/);
  assert.equal(readiness(db, r.id), "ready");
  transition(db, r.id, "created", "queued"); transition(db, r.id, "queued", "running");
  finishTask(db, r.id, "running", "succeeded", { outcome: "done", summary: "v2", filesChanged: [], artifacts: [], followUps: [] });
  assert.throws(() => requestRevision(db, r.id, "again", "chatgpt"), /limit/);
});

test("approvals: requests dedupe, only decide.ts grants, decisions are final", (t) => {
  const { db } = setup(t);
  const a = createTask(db, { title: "impl", kind: "implement", spec }, "chatgpt");
  const one = requestApproval(db, a.id, "merge", "Merge branch agent/x", "chatgpt");
  assert.equal(requestApproval(db, a.id, "merge", "again", "chatgpt").id, one.id);
  assert.equal(isApproved(db, a.id, "merge"), false);
  const granted = decideApproval(db, one.id, "granted", "looks right");
  assert.equal(granted.decidedBy, "ui");
  assert.equal(isApproved(db, a.id, "merge"), true);
  assert.throws(() => decideApproval(db, one.id, "denied"), /already decided/);
});

test("MCP code can request approvals but cannot import the module that grants them or the config writer", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (full.endsWith(".ts")) files.push(full);
    }
  };
  walk(path.join(ROOT_DIR, "src", "mcp"));
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, /agents\/decide/, file);
    assert.doesNotMatch(text, /decideApproval|setAgentsConfig/, file);
  }
});

test("usage keeps measured, estimated and list-equivalent apart", (t) => {
  const { db } = setup(t);
  const a = createTask(db, { title: "a", kind: "implement", spec }, "ui");
  const base = { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 };
  recordUsage(db, a.id, "claude-cli", "m", "subscription", { ...base, provenance: "measured", costBasis: "list_equivalent", costMicros: 5_000 });
  recordUsage(db, a.id, "codex-cli", "m", "subscription", { ...base, provenance: "unknown", costBasis: "none", costMicros: null });
  recordUsage(db, a.id, "anthropic-api", "m", "per_token", { ...base, provenance: "measured", costBasis: "billed", costMicros: 2_000 });
  const report = usageReport(db);
  assert.equal(report.billedUsd, 0.002);
  assert.equal(report.listEquivalentUsd, 0.005);
  assert.equal(report.groups.length, 3);
  assert.ok(report.groups.some((g) => g.agent === "codex-cli" && g.provenance === "unknown"));
});

test("tasks survive closing and reopening the database", (t) => {
  const { db, dataDir } = setup(t);
  const a = createTask(db, { title: "persist", kind: "implement", spec }, "chatgpt");
  transition(db, a.id, "created", "queued"); transition(db, a.id, "queued", "running");
  const reopened = openDatabase(dataDir);
  const again = getTask(reopened, a.id);
  assert.equal(again?.status, "running");
  assert.equal((again?.spec as { goal: string }).goal, "Fix add()");
});
