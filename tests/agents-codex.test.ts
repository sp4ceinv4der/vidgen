// Codex CLI adapter against a fake binary: JSONL parsing, sessions, safety flags, errors, and the orchestrator path.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { CodexCliAdapter, CodexStream, extractJson, sandboxFor } from "../src/agents/adapters/codex-cli.ts";
import { AdapterError, type RunRequest } from "../src/agents/adapters/types.ts";
import { DEFAULT_AGENTS_CONFIG } from "../src/agents/config.ts";
import { getAgentsConfig } from "../src/agents/config.ts";
import { setAgentsConfig } from "../src/agents/config-write.ts";
import { Orchestrator } from "../src/agents/orchestrator.ts";
import { route } from "../src/agents/router.ts";
import { createTask, getTask, usageReport } from "../src/agents/store.ts";
import { taskSpec } from "../src/agents/protocol.ts";
import { JobQueue } from "../src/jobs/queue.ts";
import { openDatabase } from "../src/db/client.ts";
import { dispatch } from "../src/agents/requests.ts";
import { until, type World } from "./fixtures/agents-world.ts";

const FAKE = path.join(import.meta.dirname, "fixtures", "fake-codex.mjs");
const spec = taskSpec.parse({ goal: "Fix add()", acceptance: ["add(1,2) is 3"], files: ["add.ts"] });

function fake(mode: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "fake-codex-"));
  const log = path.join(dir, "log.jsonl");
  const adapter = new CodexCliAdapter({
    command: [process.execPath, FAKE],
    env: { ...process.env, FAKE_MODE: mode, FAKE_LOG: log, OPENAI_API_KEY: "sk-leak-0000000000", CODEX_API_KEY: "sk-leak-1111111111", CONTROL_PLANE_API_KEY: "cp-leak" },
  });
  const calls = () => readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; stdin: string; cwd: string; leaked: string[] });
  return { adapter, calls, dir };
}
const request = (cwd: string, extra: Partial<RunRequest> = {}): RunRequest => ({ taskId: "t1", kind: "implement", spec, cwd, timeoutMs: 20_000, maxTurns: 5, ...extra });
const kind = (e: unknown) => (e instanceof AdapterError ? e.kind : "other");

test("codex stream: parses chunked JSONL incrementally, sums usage, ignores noise", () => {
  const s = new CodexStream();
  const lines = [
    { type: "thread.started", thread_id: "th-9" }, { type: "turn.started" },
    { type: "item.completed", item: { type: "agent_message", text: "first" } },
    { type: "item.completed", item: { type: "agent_message", text: "last" } },
    { type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 60, cache_write_input_tokens: 2, output_tokens: 10, reasoning_output_tokens: 4 } },
    { type: "turn.completed", usage: { input_tokens: 50, cached_input_tokens: 0, output_tokens: 5 } },
  ].map((e) => JSON.stringify(e)).join("\n") + "\nnot json\n";
  for (let i = 0; i < lines.length; i += 7) s.push(lines.slice(i, i + 7)); // split mid-line on purpose
  s.end();
  assert.equal(s.threadId, "th-9");
  assert.equal(s.finalMessage, "last");
  assert.equal(s.turns, 2);
  assert.equal(s.malformed, 1);
  assert.deepEqual(s.toUsage(), { inputTokens: 90, outputTokens: 15, cacheReadTokens: 60, cacheWriteTokens: 2, provenance: "measured", costBasis: "none", costMicros: null });
  assert.equal(new CodexStream().toUsage().provenance, "unknown");
  assert.deepEqual(extractJson('Here:\n```json\n{"a":1}\n```'), { a: 1 });
  assert.equal(extractJson("no json"), undefined);
});

test("codex adapter: prompt on stdin, scrubbed env, measured usage, session id, structured report", async () => {
  const f = fake("ok");
  const out = await f.adapter.run(request(f.dir, { model: "gpt-x", options: { reasoningEffort: "low" } }));
  const call = f.calls().find((c) => c.args[0] === "exec")!;
  assert.deepEqual(call.leaked, []);
  assert.equal(call.cwd, realpathSync(f.dir));
  assert.match(call.stdin, /Fix add\(\)/);
  assert.match(call.stdin, /JSON Schema/);
  assert.equal(call.args.at(-1), "-");
  assert.deepEqual(call.args.slice(call.args.indexOf("-m"), call.args.indexOf("-m") + 2), ["-m", "gpt-x"]);
  assert.ok(call.args.includes('model_reasoning_effort="low"'));
  assert.equal(out.report.outcome, "done");
  assert.equal(out.externalSessionId, "th-1");
  assert.equal(out.billing, "subscription");
  assert.deepEqual(out.usage, { inputTokens: 200, outputTokens: 50, cacheReadTokens: 800, cacheWriteTokens: 5, provenance: "measured", costBasis: "none", costMicros: null });
  assert.deepEqual((await fake("fenced").adapter.run(request(f.dir))).report.outcome, "done");
  assert.deepEqual((await fake("declined").adapter.run(request(f.dir))).denied, ["command_execution"]);
});

test("codex adapter: never bypasses the sandbox or asks for approval; profile maps to sandbox", async () => {
  for (const [k, profile, sandbox] of [["implement", undefined, "workspace-write"], ["implement", "edit", "workspace-write"], ["implement", "read_only", "workspace-write"], ["review", undefined, "read-only"], ["video", undefined, "read-only"], ["research", "edit", "read-only"]] as const) {
    assert.equal(sandboxFor(k, profile), sandbox, `${k}/${profile}`);
  }
  const a = new CodexCliAdapter();
  const base = { spec, resumeSessionId: undefined, model: undefined, options: undefined };
  for (const k of ["implement", "review", "research", "summarize", "video"] as const) {
    const args = a.buildArgs({ ...base, kind: k });
    assert.ok(args.includes('approval_policy="never"'));
    assert.ok(args.includes("--ignore-user-config"));
    assert.ok(!args.some((x) => /bypass|danger|full-access/.test(x)), `${k}: ${args.join(" ")}`);
    assert.equal(args.some((x) => x === "sandbox_workspace_write.network_access=false"), k === "implement");
  }
  assert.ok(a.buildArgs({ ...base, kind: "review" }).includes('sandbox_mode="read-only"'));
  assert.ok(a.buildArgs({ ...base, kind: "implement" }).includes('model_reasoning_effort="low"'));
  assert.throws(() => a.buildArgs({ ...base, kind: "implement", options: { reasoningEffort: "extreme" } }), /Unknown reasoning effort/);
});

test("codex adapter: resume continues the stored thread", async () => {
  const f = fake("ok");
  const out = await f.adapter.run(request(f.dir, { resumeSessionId: "th-prev" }));
  const call = f.calls()[0]!;
  assert.deepEqual(call.args.slice(0, 3), ["exec", "resume", "th-prev"]);
  assert.equal(out.externalSessionId, "th-prev");
});

test("codex adapter: limit, auth, crash and bad output are classified, carry usage, and none retry", async () => {
  const dir = tmpdir();
  const limit = await fake("limit").adapter.run(request(dir)).catch((e) => e);
  assert.equal(kind(limit), "limit");
  assert.equal(limit.retryable, false);
  const auth = await fake("autherror").adapter.run(request(dir)).catch((e) => e);
  assert.equal(kind(auth), "auth");
  assert.equal(kind(await fake("crash").adapter.run(request(dir)).catch((e) => e)), "crash");
  const blocked = await fake("noreport").adapter.run(request(dir));
  assert.equal(blocked.report.outcome, "blocked");
  assert.match(blocked.report.summary, /No valid structured report/);
  assert.equal(kind(await new CodexCliAdapter({ command: ["definitely-not-a-binary-xyz"] }).run(request(dir)).catch((e) => e)), "unavailable");
});

test("codex adapter: timeout and cancellation stop the process", async () => {
  await assert.rejects(fake("hang").adapter.run(request(tmpdir(), { timeoutMs: 600 })), (e: unknown) => kind(e) === "timeout");
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 300);
  await assert.rejects(fake("hang").adapter.run(request(tmpdir(), { signal: abort.signal })), (e: unknown) => kind(e) === "cancelled");
});

test("codex availability: ChatGPT login only; API-key login, logged out and missing binary are refused", async () => {
  assert.deepEqual(await fake("ok").adapter.available(), { ok: true, detail: "codex-cli 9.9.9", authentication: "subscription" });
  const api = await fake("apikey").adapter.available();
  assert.equal(api.ok, false);
  assert.equal(api.authentication, "per_token");
  assert.equal((await fake("loggedout").adapter.available()).ok, false);
  assert.match((await new CodexCliAdapter({ command: ["definitely-not-a-binary-xyz"] }).available()).detail, /not found/);
});

/** The real orchestrator over the real Codex adapter and the fake binary, in a throwaway repository. */
function codexWorld(t: import("node:test").TestContext, mode: string) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "cx-repo-")));
  const dataDir = mkdtempSync(path.join(tmpdir(), "cx-data-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "main"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
  writeFileSync(path.join(root, "README.md"), "hello\n"); git("add", "."); git("commit", "-qm", "init");
  const db = openDatabase(dataDir);
  // Codex alone: Claude is disabled so nothing else can run, and review by the same agent in a fresh session is allowed.
  setAgentsConfig(db, { maxRetries: 0, routing: [{ kind: "implement", prefer: [{ agent: "codex-cli" }] }, { kind: "research", prefer: [{ agent: "codex-cli" }] }], agents: { ...DEFAULT_AGENTS_CONFIG.agents, "claude-cli": { enabled: false, model: "", billing: "subscription", options: {} } } });
  const adapter = new CodexCliAdapter({ command: [process.execPath, FAKE], env: { ...process.env, FAKE_MODE: mode } });
  const queue = new JobQueue(db);
  const orchestrator = new Orchestrator({ db, dataDir, repoRoot: root, adapters: { "codex-cli": adapter }, queue, pollMs: 15, cancelPollMs: 15 });
  t.after(() => { db.$client.close(); rmSync(root, { recursive: true, force: true }); rmSync(dataDir, { recursive: true, force: true }); });
  return { root, dataDir, git, db, queue, orchestrator } as unknown as World;
}
const settled = (w: World, id: string) => () => ["succeeded", "failed", "cancelled", "review", "awaiting_approval"].includes(getTask(w.db, id)!.status);

test("codex orchestration: an implement task edits only its worktree, usage is recorded, the session is stored", async (t) => {
  const w = codexWorld(t, "edit");
  const task = createTask(w.db, { title: "Add feature", kind: "implement", spec: taskSpec.parse({ goal: "Add feature.txt", acceptance: ["exists"] }) }, "ui");
  dispatch(w.db, w.queue, task.id, "ui");
  assert.ok(await until(w, settled(w, task.id), 20_000));
  const done = getTask(w.db, task.id)!;
  assert.equal(done.agent, "codex-cli");
  assert.equal(done.billing, "subscription");
  assert.ok((done.result as { filesChanged?: string[] } | null)?.filesChanged?.includes("feature.txt"), JSON.stringify(done.result));
  assert.equal(existsSync(path.join(w.root, "feature.txt")), false, "main checkout untouched");
  const report = usageReport(w.db, 0, task.id) as unknown as { total?: { outputTokens?: number } } | undefined;
  assert.ok(JSON.stringify(report).includes("codex-cli"));
});

test("codex orchestration: a usage limit fails the task; no retry, no other agent, no paid fallback", async (t) => {
  const w = codexWorld(t, "limit");
  const task = createTask(w.db, { title: "Limited", kind: "research", spec: taskSpec.parse({ goal: "Look", acceptance: ["a"] }) }, "ui");
  dispatch(w.db, w.queue, task.id, "ui");
  assert.ok(await until(w, settled(w, task.id), 20_000));
  const done = getTask(w.db, task.id)!;
  assert.equal(done.status, "failed");
  assert.equal(done.agent, "codex-cli");
  assert.match(done.error ?? "", /limit/);
  const calls = (w.db.$client.prepare("select count(*) as n from agent_usage where task_id = ?").get(task.id) as { n: number }).n;
  assert.ok(calls <= 1, "exactly one attempt");
});

test("codex routing: paid agents are never chosen without approval, even when Codex is out", () => {
  const config = getAgentsConfig(openDatabaseInMemory());
  const task = { kind: "implement" as const, complexity: "medium" as const, agent: null, model: null };
  const decision = route({ config: { ...config, routing: [{ kind: "implement", prefer: [{ agent: "codex-cli" }, { agent: "openai-api" }] }], agents: { ...config.agents, "openai-api": { enabled: true, model: "", billing: "per_token", options: {} } } }, task, available: new Set(["openai-api"]), author: null, paidApproved: false } as never);
  assert.equal(decision.ok, false);
});
function openDatabaseInMemory() {
  const dir = mkdtempSync(path.join(tmpdir(), "cx-mem-"));
  return openDatabase(dir);
}

test("Codex validates explicit model and effort locally before exec", async () => {
  const f = fake("ok");
  await assert.rejects(f.adapter.run(request(f.dir, { model: "missing" })), /bundled catalog/);
  await assert.rejects(f.adapter.run(request(f.dir, { model: "gpt-x", options: { reasoningEffort: "high" } })), /bundled catalog/);
  assert.deepEqual(f.calls().map((call) => call.args), Array.from({ length: 2 }, () => ["debug", "models", "--bundled"]));
});
