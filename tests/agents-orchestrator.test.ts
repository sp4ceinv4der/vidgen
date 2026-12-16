// The orchestrator against real git, a real SQLite queue and scriptable fake adapters: workflow, routing,
// approvals, limits, cancellation, emergency stop, restart recovery and the studio's approval routes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { eq } from "drizzle-orm";
import { openDatabase } from "../src/db/client.ts";
import { agentApprovals, agentMessages, agentTasks, agentUsage, jobs } from "../src/db/schema.ts";
import { AdapterError } from "../src/agents/adapters/types.ts";
import { readArtifact } from "../src/agents/artifacts.ts";
import { DEFAULT_AGENTS_CONFIG, getAgentsConfig } from "../src/agents/config.ts";
import { setAgentsConfig } from "../src/agents/config-write.ts";
import { decideApproval } from "../src/agents/decide.ts";
import { AGENT_JOB, createReviewedChange, Orchestrator } from "../src/agents/orchestrator.ts";
import { taskSpec, type AgentId } from "../src/agents/protocol.ts";
import { route } from "../src/agents/router.ts";
import { createTask, getTask, listTasks, reconcileCompletions, taskCompletion, transition, usageReport, type AgentTask } from "../src/agents/store.ts";
import { deliverCompletions } from "../src/agents/notifications.ts";
import { verifyTask } from "../src/agents/verify.ts";
import { AGENT_TOOLS } from "../src/mcp/agent-tools.ts";
import { JobQueue } from "../src/jobs/queue.ts";
import { API } from "../src/server/contract.ts";
import { buildServer } from "../src/server/server.ts";
import { destroy, testApp } from "./helpers.ts";
import { FakeAdapter } from "./fixtures/fake-adapter.ts";
import { finished, messages, spec, statusOf, until, world } from "./fixtures/agents-world.ts";

test("implement then independent review: git-measured result, diff by reference, different agent, merge only requested", async (t) => {
  const w = world(t);
  const { implement, review } = createReviewedChange(w.db, { title: "Add feature", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(implement.id);
  w.orchestrator.dispatchTask(review.id);
  assert.ok(await until(w, finished(w, implement.id, review.id)));

  const done = getTask(w.db, implement.id)!;
  assert.equal(done.status, "succeeded");
  assert.equal(done.agent, "claude-cli");
  const result = done.result as { filesChanged: string[]; artifacts: { id: string; kind: string }[] };
  assert.deepEqual(result.filesChanged, ["feature.txt"], "changed files come from git, not from the agent");
  assert.equal(result.artifacts[0]?.kind, "diff");
  assert.match(readArtifact(w.db, w.dataDir, result.artifacts[0]!.id)!.text, /\+by /);
  assert.match(w.git("log", "--format=%s", done.branch!), /agent .*Add feature/, "work is committed on its own branch");
  assert.equal(w.git("branch", "--show-current").trim(), "main");
  assert.ok(!existsSync(path.join(w.root, "feature.txt")), "the main checkout is untouched");
  assert.ok(!existsSync(path.join(w.dataDir, done.worktreePath!)), "the worktree directory is cleaned up");

  const reviewed = getTask(w.db, review.id)!;
  assert.equal(reviewed.status, "succeeded");
  assert.equal(reviewed.agent, "codex-cli", "the reviewer is a different agent");
  const reviewer = w.adapters["codex-cli"]!;
  assert.match(reviewer.calls[0]!.attachment!.text, /feature\.txt/, "the reviewer receives the diff");
  assert.equal(reviewer.seenFiles[0]!["feature.txt"], true, "and works on a checkout that contains the change");
  assert.notEqual(reviewer.calls[0]!.cwd, w.adapters["claude-cli"]!.calls[0]!.cwd);
  assert.equal(reviewed.branch, null, "a review worktree is detached; nothing to merge");

  const merge = w.db.select().from(agentApprovals).where(eq(agentApprovals.taskId, implement.id)).all();
  assert.deepEqual(merge.map((a) => [a.action, a.status]), [["merge", "pending"]], "a merge is requested and waits for the owner");
  assert.equal(w.db.select().from(agentUsage).all().length, 2);
  assert.equal(usageReport(w.db).listEquivalentUsd, 0.002);
});

test("explicit same-agent review runs in a fresh session and says so; sameAgentReview=false refuses", async (t) => {
  const w = world(t, { "claude-cli": {}, "codex-cli": { available: false } }, {
    routing: [{ kind: "implement", prefer: [{ agent: "claude-cli" }] }, { kind: "review", prefer: [{ agent: "claude-cli" }] }],
  });
  const { implement, review } = createReviewedChange(w.db, { title: "A", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(implement.id);
  w.orchestrator.dispatchTask(review.id);
  assert.ok(await until(w, finished(w, implement.id, review.id)));
  assert.equal(getTask(w.db, review.id)!.agent, "claude-cli");
  assert.ok(messages(w, review.id).some((m) => /fresh session that saw only the diff/.test(m)));
  assert.equal(w.adapters["claude-cli"]!.calls[1]!.resumeSessionId, undefined, "the reviewer does not resume the author's session");

  const strict = world(t, { "claude-cli": {}, "codex-cli": { available: false } }, { sameAgentReview: false });
  const pair = createReviewedChange(strict.db, { title: "B", spec: spec() }, "ui");
  strict.orchestrator.dispatchTask(pair.implement.id);
  strict.orchestrator.dispatchTask(pair.review.id);
  assert.ok(await until(strict, finished(strict, pair.implement.id, pair.review.id)));
  assert.equal(statusOf(strict, pair.review.id), "failed");
  assert.match(getTask(strict.db, pair.review.id)!.error ?? "", /No agent is available \(codex-cli unavailable\)/);
});

test("changes requested: a bounded revision loop that builds on the previous branch", async (t) => {
  const w = world(t, { "claude-cli": {}, "codex-cli": { verdicts: ["changes_requested", "approve"] } });
  const { implement, review } = createReviewedChange(w.db, { title: "Loop", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(implement.id);
  w.orchestrator.dispatchTask(review.id);
  assert.ok(await until(w, () => listTasks(w.db).length === 4 && listTasks(w.db).every((x) => x.status === "succeeded")));
  const tasks = listTasks(w.db).sort((a, b) => a.createdAt - b.createdAt || a.title.localeCompare(b.title));
  const revision = tasks.find((x) => x.iteration === 2 && x.kind === "implement")!;
  assert.equal(revision.parentId, implement.id);
  assert.match((revision.spec as { notes: string }).notes, /Handle the empty case/);
  assert.equal(w.adapters["claude-cli"]!.seenFiles[1]!["feature.txt"], true, "the revision starts from the first attempt's branch");
  const approvals = w.db.select().from(agentApprovals).all();
  assert.deepEqual(approvals.map((a) => `${a.taskId === revision.id ? "revision" : "other"}:${a.action}`), ["revision:merge"], "merge is requested for the approved revision only");
});

test("the loop stops at maxIterations and leaves the decision to the owner", async (t) => {
  const w = world(t, { "claude-cli": {}, "codex-cli": { verdicts: ["changes_requested"] } }, { maxIterations: 2 });
  const { implement, review } = createReviewedChange(w.db, { title: "Stubborn", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(implement.id);
  w.orchestrator.dispatchTask(review.id);
  assert.ok(await until(w, () => listTasks(w.db).length === 4 && listTasks(w.db).every((x) => ["succeeded", "failed"].includes(x.status))));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(listTasks(w.db).length, 4, "no third round");
  const second = listTasks(w.db).find((x) => x.iteration === 2)!;
  assert.ok(messages(w, second.id).some((m) => /iteration_limit/.test(m)));
  assert.equal(w.db.select().from(agentApprovals).all().length, 0, "nothing to merge");
});

test("ChatGPT-requested coding waits for the owner's approval; read-only and UI requests do not", async (t) => {
  const w = world(t);
  const code = createTask(w.db, { title: "Remote code", kind: "implement", spec: spec() }, "chatgpt");
  const read = createTask(w.db, { title: "Remote read", kind: "research", spec: spec("Summarize README") }, "chatgpt");
  const local = createTask(w.db, { title: "Local code", kind: "implement", spec: spec() }, "ui");
  const asked = w.orchestrator.dispatchTask(code.id);
  assert.equal(asked.queued, false);
  assert.ok(asked.approvalId);
  assert.equal(w.orchestrator.dispatchTask(read.id).queued, true);
  assert.equal(w.orchestrator.dispatchTask(local.id).queued, true);
  assert.ok(await until(w, finished(w, read.id, local.id)));
  assert.equal(statusOf(w, code.id), "created", "nothing ran for the unapproved request");
  assert.equal(w.adapters["claude-cli"]!.calls.filter((c) => c.taskId === code.id).length, 0);

  decideApproval(w.db, asked.approvalId!, "granted", "ok");
  assert.ok(await until(w, finished(w, code.id)));
  assert.equal(statusOf(w, code.id), "succeeded", "the sweep dispatches an approved task");
});

test("dispatch refuses while the emergency stop is on", (t) => {
  const w = world(t);
  const task = createTask(w.db, { title: "x", kind: "research", spec: spec() }, "ui");
  w.orchestrator.emergencyStop();
  assert.throws(() => w.orchestrator.dispatchTask(task.id), /Emergency stop/);
});

test("concurrency: at most two run at once by default, one when configured", async (t) => {
  const w = world(t, { "claude-cli": { delayMs: 150 } });
  const ids = Array.from({ length: 5 }, (_, i) => createTask(w.db, { title: `r${i}`, kind: "research", spec: spec(`Q${i}`) }, "ui").id);
  ids.forEach((id) => w.orchestrator.dispatchTask(id));
  assert.ok(await until(w, finished(w, ...ids)));
  assert.equal(w.adapters["claude-cli"]!.maxActive, 2);

  const solo = world(t, { "claude-cli": { delayMs: 100 } }, { maxConcurrency: 1 });
  const more = Array.from({ length: 3 }, (_, i) => createTask(solo.db, { title: `s${i}`, kind: "research", spec: spec(`Q${i}`) }, "ui").id);
  more.forEach((id) => solo.orchestrator.dispatchTask(id));
  assert.ok(await until(solo, finished(solo, ...more)));
  assert.equal(solo.adapters["claude-cli"]!.maxActive, 1);
});

test("dependencies: a task waits for its prerequisite and is failed, not run, when it fails", async (t) => {
  const w = world(t, { "claude-cli": { fail: new AdapterError("crash", "boom") } });
  const first = createTask(w.db, { title: "first", kind: "research", spec: spec() }, "ui");
  const second = createTask(w.db, { title: "second", kind: "research", spec: spec(), dependsOn: [first.id] }, "ui");
  w.orchestrator.dispatchTask(second.id);
  w.orchestrator.dispatchTask(first.id);
  assert.ok(await until(w, finished(w, first.id, second.id)));
  assert.equal(statusOf(w, first.id), "failed");
  assert.equal(statusOf(w, second.id), "failed");
  assert.match(getTask(w.db, second.id)!.error ?? "", /depends on/);
  assert.equal(w.adapters["claude-cli"]!.calls.length, 1, "the dependant never reached an agent");
});

test("no automatic fallback: a usage limit fails the task and nothing else is tried, paid or not", async (t) => {
  const w = world(t, { "claude-cli": { fail: new AdapterError("limit", "Usage limit reached") }, "codex-cli": {}, "anthropic-api": { billing: "per_token" } },
    { agents: { ...DEFAULT_AGENTS_CONFIG.agents, "anthropic-api": { enabled: true, model: "m", billing: "per_token", options: {} } },
      routing: [{ kind: "research", prefer: [{ agent: "claude-cli" }, { agent: "codex-cli" }, { agent: "anthropic-api" }] }] });
  const task = createTask(w.db, { title: "limited", kind: "research", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(task.id);
  assert.ok(await until(w, finished(w, task.id)));
  assert.equal(statusOf(w, task.id), "failed");
  assert.match(getTask(w.db, task.id)!.error ?? "", /limit/);
  assert.equal(w.adapters["codex-cli"]!.calls.length, 0);
  assert.equal(w.adapters["anthropic-api"]!.calls.length, 0);
});

test("a paid adapter is used only after the owner approves it for that task", async (t) => {
  const w = world(t, { "claude-cli": { available: false }, "anthropic-api": { billing: "per_token" } },
    { agents: { ...DEFAULT_AGENTS_CONFIG.agents, "anthropic-api": { enabled: true, model: "m", billing: "per_token", options: {} } },
      routing: [{ kind: "research", prefer: [{ agent: "claude-cli" }, { agent: "anthropic-api" }] }] });
  const task = createTask(w.db, { title: "paid?", kind: "research", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(task.id);
  const asked = () => w.db.select().from(agentApprovals).where(eq(agentApprovals.taskId, task.id)).all();
  assert.ok(await until(w, () => asked().length === 1, 5_000));
  assert.equal(asked()[0]!.action, "paid_fallback");
  assert.equal(w.adapters["anthropic-api"]!.calls.length, 0, "not used while the approval is pending");
  decideApproval(w.db, asked()[0]!.id, "granted");
  // The router waits 30 s between looks; wake the job instead of waiting.
  w.db.update(jobs).set({ runAfter: 0 }).run();
  assert.ok(await until(w, finished(w, task.id)));
  assert.equal(getTask(w.db, task.id)!.agent, "anthropic-api");
  assert.equal(getTask(w.db, task.id)!.billing, "per_token");
});

test("an interrupted per-token task is never re-run automatically", async (t) => {
  const w = world(t, { "claude-cli": {} });
  const task = createTask(w.db, { title: "billed", kind: "research", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(task.id);
  transition(w.db, task.id, "queued", "running", { agent: "anthropic-api", billing: "per_token" });
  assert.ok(await until(w, finished(w, task.id)));
  assert.equal(statusOf(w, task.id), "failed");
  assert.match(getTask(w.db, task.id)!.error ?? "", /may have been billed/);
  assert.equal(w.adapters["claude-cli"]!.calls.length, 0);
});

test("restart: a task left running by a dead orchestrator is picked up again and completed", async (t) => {
  const w = world(t);
  const task = createTask(w.db, { title: "survivor", kind: "implement", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(task.id);
  // A previous orchestrator claimed the job, started the task, and died: its lease is already expired.
  const claimed = w.queue.claim("dead-worker", -1, [AGENT_JOB])!;
  assert.equal(claimed.payload && (claimed.payload as { taskId: string }).taskId, task.id);
  transition(w.db, task.id, "queued", "running", { agent: "claude-cli", billing: "subscription" });
  assert.equal(statusOf(w, task.id), "running");
  assert.ok(await until(w, finished(w, task.id)));
  assert.equal(statusOf(w, task.id), "succeeded", `${getTask(w.db, task.id)!.error} | ${messages(w, task.id).join(" | ")}`);
  assert.deepEqual((getTask(w.db, task.id)!.result as { filesChanged: string[] }).filesChanged, ["feature.txt"]);
});

test("a job that dies without finishing its task is repaired by the sweep", async (t) => {
  const w = world(t);
  const task = createTask(w.db, { title: "orphan", kind: "research", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(task.id);
  w.db.update(jobs).set({ status: "failed", lastError: "worker crashed" }).run();
  w.orchestrator.sweep();
  assert.equal(statusOf(w, task.id), "failed");
  assert.match(getTask(w.db, task.id)!.error ?? "", /worker crashed/);
});

test("cancelling a running task kills its agent", async (t) => {
  const w = world(t, { "claude-cli": { hang: true } });
  const task = createTask(w.db, { title: "hang", kind: "research", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(task.id);
  const stop = new AbortController();
  const running = w.orchestrator.run(stop.signal);
  while (w.adapters["claude-cli"]!.active === 0) await new Promise((r) => setTimeout(r, 20));
  assert.equal(statusOf(w, task.id), "running");
  assert.equal(w.orchestrator.cancelTask(task.id), true);
  while (w.adapters["claude-cli"]!.active > 0) await new Promise((r) => setTimeout(r, 20));
  stop.abort();
  await running;
  assert.equal(w.adapters["claude-cli"]!.aborted, 1);
  assert.equal(statusOf(w, task.id), "cancelled");
});

test("emergency stop kills running agents and starts nothing until resumed", async (t) => {
  const w = world(t, { "claude-cli": { hang: true } }, { maxConcurrency: 1 });
  const a = createTask(w.db, { title: "a", kind: "research", spec: spec() }, "ui");
  const b = createTask(w.db, { title: "b", kind: "research", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(a.id);
  w.orchestrator.dispatchTask(b.id);
  const stop = new AbortController();
  const running = w.orchestrator.run(stop.signal);
  while (w.adapters["claude-cli"]!.active === 0) await new Promise((r) => setTimeout(r, 20));
  w.orchestrator.emergencyStop();
  while (w.adapters["claude-cli"]!.active > 0) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(statusOf(w, a.id), "cancelled");
  assert.equal(getTask(w.db, a.id)!.error, "Emergency stop.");
  assert.equal(statusOf(w, b.id), "queued", "the queued task did not start");
  assert.equal(w.adapters["claude-cli"]!.calls.length, 1);
  w.adapters["claude-cli"]!.set({ hang: false });
  w.orchestrator.resume();
  while (statusOf(w, b.id) !== "succeeded") await new Promise((r) => setTimeout(r, 30));
  stop.abort();
  await running;
});

test("an agent that touches secrets or changes nothing is stopped as blocked and nothing is committed", async (t) => {
  const w = world(t, { "claude-cli": { edit: (cwd) => writeFileSync(path.join(cwd, ".env"), "KEY=1\n") } });
  const bad = createTask(w.db, { title: "bad", kind: "implement", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(bad.id);
  assert.ok(await until(w, finished(w, bad.id)));
  const task = getTask(w.db, bad.id)!;
  assert.equal(task.status, "failed");
  assert.match((task.result as { summary: string }).summary, /protected files/);
  assert.doesNotMatch(w.git("log", "--all", "--format=%s"), /agent /, "no commit was made");

  const lazy = world(t, { "claude-cli": { edit: () => {} } });
  const none = createTask(lazy.db, { title: "lazy", kind: "implement", spec: spec() }, "ui");
  lazy.orchestrator.dispatchTask(none.id);
  assert.ok(await until(lazy, finished(lazy, none.id)));
  assert.equal(statusOf(lazy, none.id), "failed");
  assert.match((getTask(lazy.db, none.id)!.result as { summary: string }).summary, /No files were changed/);
});

test("blocked Codex work retains its commit and diff and exposes owner verification", async (t) => {
  const w = world(t, { "codex-cli": {
    outcome: "blocked",
    edit: (cwd) => writeFileSync(path.join(cwd, ".gitattributes"), "*.txt export-ignore\n"),
  } });
  const task = createTask(w.db, { title: "verification", kind: "implement", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(task.id);
  assert.ok(await until(w, finished(w, task.id)));
  const done = getTask(w.db, task.id)!;
  const result = done.result as import("../src/agents/protocol.ts").TaskResult;
  assert.equal(result.outcome, "blocked");
  assert.equal(result.commit, w.git("rev-parse", done.branch!).trim());
  assert.equal(result.artifacts[0]?.kind, "diff");
  assert.equal(result.verification, undefined);

  await assert.rejects(verifyTask(w.db, w.root, task.id, "b".repeat(40)), /exact recorded commit/);
  // Attribute changes block checkout.
  const verification = await verifyTask(w.db, w.root, task.id, result.commit!);
  assert.equal(verification.status, "blocked");
  assert.deepEqual(verification.checks.map((check) => check.status), ["blocked", "blocked"]);
  for (const name of ["get_task_status", "get_task_result"]) {
    const tool = AGENT_TOOLS.find((entry) => entry.name === name)!;
    const report = await tool.run({ db: w.db, dataDir: w.dataDir, root: w.root, planning: {} as never }, { task: task.id });
    assert.deepEqual((report as { verification: unknown }).verification, verification);
  }
});

test("native verification checks the detached commit with isolated runtime directories", async (t) => {
  const w = world(t, { "codex-cli": { edit: (cwd) => {
    mkdirSync(path.join(cwd, "tests"));
    writeFileSync(path.join(cwd, "tests", "native.test.ts"), `
      import assert from "node:assert/strict";
      import { readFileSync } from "node:fs";
      import { test } from "node:test";
      test("isolated", () => {
        assert.equal(readFileSync("feature.txt", "utf8"), "reviewed");
        assert.equal(process.env.VERIFICATION_FIXTURE, undefined);
        assert.notEqual(process.env.HOME, process.cwd());
        assert.notEqual(process.env.HOME, process.env.DOCUMENTARY_DATA_DIR);
      });
    `);
    writeFileSync(path.join(cwd, "feature.txt"), "reviewed");
  } } });
  writeFileSync(path.join(w.root, "package-lock.json"), "{}");
  w.git("add", "package-lock.json");
  w.git("commit", "-m", "Verification lockfile");
  const deps = path.join(w.root, "node_modules", "typescript", "bin");
  mkdirSync(deps, { recursive: true });
  writeFileSync(path.join(deps, "tsc"), 'if (process.env.VERIFICATION_FIXTURE) process.exit(1);');
  const task = createTask(w.db, { title: "native checks", kind: "implement", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(task.id);
  assert.ok(await until(w, finished(w, task.id)));
  const result = getTask(w.db, task.id)!.result as import("../src/agents/protocol.ts").TaskResult;
  writeFileSync(path.join(w.root, "feature.txt"), "dirty");
  const previous = process.env.VERIFICATION_FIXTURE;
  process.env.VERIFICATION_FIXTURE = "fixture";
  try {
    const verification = await verifyTask(w.db, w.root, task.id, result.commit!);
    assert.equal(verification.backend, "native");
    assert.equal(verification.status, "passed");
    assert.deepEqual(verification.checks.map((check) => check.exitCode), [0, 0]);
    assert.doesNotMatch(w.git("worktree", "list"), /flibustier-verify-/);
    assert.equal(readFileSync(path.join(w.root, "feature.txt"), "utf8"), "dirty");
  } finally {
    if (previous === undefined) delete process.env.VERIFICATION_FIXTURE;
    else process.env.VERIFICATION_FIXTURE = previous;
  }
});

test("completion events reconcile once and retain delivery status", async (t) => {
  const w = world(t);
  const task = createTask(w.db, { title: "completion", kind: "research", spec: spec() }, "ui");
  transition(w.db, task.id, "created", "cancelled");
  const original = taskCompletion(w.db, task.id)!;
  assert.equal(original.status, "cancelled");
  w.db.delete(agentMessages).where(eq(agentMessages.taskId, task.id)).run();
  reconcileCompletions(w.db);
  reconcileCompletions(w.db);
  assert.deepEqual(taskCompletion(w.db, task.id), original);
  await deliverCompletions(w.db, false);
  reconcileCompletions(w.db);
  assert.deepEqual(taskCompletion(w.db, task.id), { ...original, delivery: "disabled" });
  assert.equal(w.db.select().from(agentMessages).where(eq(agentMessages.taskId, task.id)).all().length, 1);
});

test("agents get only tracked files: ignored and untracked files in the repository are absent from the worktree", async (t) => {
  const w = world(t, { "claude-cli": { edit: (cwd) => { assert.ok(!existsSync(path.join(cwd, "secret.local"))); writeFileSync(path.join(cwd, "feature.txt"), "x\n"); } } });
  writeFileSync(path.join(w.root, "secret.local"), "private\n");
  const task = createTask(w.db, { title: "isolated", kind: "implement", spec: spec() }, "ui");
  w.orchestrator.dispatchTask(task.id);
  assert.ok(await until(w, finished(w, task.id)));
  assert.equal(statusOf(w, task.id), "succeeded", `${getTask(w.db, task.id)!.error} | ${messages(w, task.id).join(" | ")}`);
});

test("router: pinned agent, complexity precedence, disabled and unavailable skipped, review tiers", () => {
  const config = { ...DEFAULT_AGENTS_CONFIG, routing: [
    { kind: "implement" as const, prefer: [{ agent: "claude-cli" as const }] },
    { kind: "implement" as const, complexity: "high" as const, prefer: [{ agent: "codex-cli" as const, model: "big" }] },
  ] };
  const base = { kind: "implement" as const, complexity: "medium" as const, agent: null, model: null };
  const both = { "claude-cli": true, "codex-cli": true };
  const pick = (r: ReturnType<typeof route>) => (r.ok ? `${r.candidate.agent}/${r.candidate.model}` : r.reason);
  assert.equal(pick(route({ config, task: base, available: both, paidApproved: false })), "claude-cli/");
  assert.equal(pick(route({ config, task: { ...base, complexity: "high" }, available: both, paidApproved: false })), "codex-cli/big");
  assert.equal(pick(route({ config, task: { ...base, agent: "codex-cli", model: "x" }, available: both, paidApproved: false })), "codex-cli/x");
  assert.match(pick(route({ config, task: base, available: { "claude-cli": false }, paidApproved: false })), /No agent is available/);
  assert.match(pick(route({ config, task: { ...base, kind: "video" }, available: both, paidApproved: false })), /No enabled agent/);
  const review = { kind: "review" as const, complexity: "medium" as const, agent: null, model: null };
  const author = { agent: "claude-cli", model: "" };
  assert.equal(pick(route({ config: DEFAULT_AGENTS_CONFIG, task: review, available: both, author, paidApproved: false })), "codex-cli/");
  assert.match(pick(route({ config: DEFAULT_AGENTS_CONFIG, task: review, available: { "claude-cli": true }, author, paidApproved: false })), /No agent is available/);
});

test("studio approval routes: list, decide once, local origins only; MCP cannot reach them", async (t) => {
  const context = testApp();
  t.after(() => destroy(context));
  const db = context.app.llm.db;
  const server = buildServer(context.app);
  const task = createTask(db, { title: "gated", kind: "implement", spec: spec() }, "chatgpt");
  const approval = new Orchestrator({ db, dataDir: context.dataDir, repoRoot: process.cwd(), adapters: {}, queue: new JobQueue(db) }).dispatchTask(task.id);
  const list = (await server.inject({ url: `${API}/ai/agents/approvals` })).json();
  assert.equal(list[0].taskId, task.id);
  assert.equal(list[0].action, "dispatch");
  const evil = await server.inject({ method: "POST", url: `${API}/ai/agents/approvals/${approval.approvalId}`, headers: { origin: "https://evil.example" }, payload: { decision: "granted" } });
  assert.equal(evil.statusCode, 403);
  const rebind = await server.inject({ method: "POST", url: `${API}/ai/agents/approvals/${approval.approvalId}`, headers: { host: "evil.example" }, payload: { decision: "granted" } });
  assert.equal(rebind.statusCode, 403);
  assert.equal(db.select().from(agentApprovals).get()!.status, "pending");
  const ok = await server.inject({ method: "POST", url: `${API}/ai/agents/approvals/${approval.approvalId}`, headers: { origin: "http://localhost:4310" }, payload: { decision: "granted", note: "fine" } });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().decidedBy, "ui");
  assert.equal((await server.inject({ method: "POST", url: `${API}/ai/agents/approvals/${approval.approvalId}`, payload: { decision: "denied" } })).statusCode, 404, "a decision is final");
  assert.equal((await server.inject({ method: "PUT", url: `${API}/ai/agents/emergency-stop`, payload: { on: true } })).json().emergencyStop, true);
  assert.equal(getAgentsConfig(db).emergencyStop, true);
  assert.equal(db.select().from(agentTasks).all().length, 1);
});

test("LIVE: implement then review through the orchestrator with the real Claude CLI", { skip: process.env.AGENTS_LIVE !== "1", timeout: 600_000 }, async (t) => {
  const { ClaudeCliAdapter } = await import("../src/agents/adapters/claude-cli.ts");
  const w = world(t, {}, {
    agents: { ...DEFAULT_AGENTS_CONFIG.agents, "claude-cli": { enabled: true, model: process.env.AGENTS_LIVE_MODEL ?? "haiku", billing: "subscription", options: {} }, "codex-cli": { enabled: false, model: "", billing: "subscription", options: {} } },
  });
  writeFileSync(path.join(w.root, "add.ts"), "export const add = (a: number, b: number) => a - b;\n");
  w.git("add", "."); w.git("commit", "-qm", "buggy add");
  const live = new Orchestrator({ db: w.db, dataDir: w.dataDir, repoRoot: w.root, adapters: { "claude-cli": new ClaudeCliAdapter() }, queue: w.queue, pollMs: 200, cancelPollMs: 500 });
  const { implement, review } = createReviewedChange(w.db, { title: "Fix add", spec: spec("add() in add.ts subtracts. Make it add.", { acceptance: ["add(1,2) returns 3"], files: ["add.ts"], limits: { maxTurns: 10, timeoutSec: 240 } }) }, "ui");
  live.dispatchTask(implement.id);
  live.dispatchTask(review.id);
  const stop = new AbortController();
  const running = live.run(stop.signal);
  const deadline = Date.now() + 500_000;
  while (!finished(w, implement.id, review.id)() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 500));
  stop.abort();
  await running;
  const a = getTask(w.db, implement.id)!;
  const b = getTask(w.db, review.id)!;
  console.log(JSON.stringify({ implement: { status: a.status, files: (a.result as { filesChanged: string[] } | null)?.filesChanged, summary: (a.result as { summary: string } | null)?.summary.slice(0, 160), error: a.error },
    review: { status: b.status, verdict: (b.result as { review?: { verdict: string } } | null)?.review?.verdict, error: b.error }, usage: usageReport(w.db).groups, messages: messages(w, review.id) }));
  assert.equal(a.status, "succeeded", a.error ?? "");
  assert.deepEqual((a.result as { filesChanged: string[] }).filesChanged, ["add.ts"]);
  assert.match(w.git("show", `${a.branch}:add.ts`), /a \+ b/);
  assert.match(readFileSync(path.join(w.root, "add.ts"), "utf8"), /a - b/, "main checkout untouched");
  assert.equal(b.status, "succeeded", b.error ?? "");
});
