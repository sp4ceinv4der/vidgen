// Claude CLI adapter (against a fake binary), worktrees and artifacts (against real git), prompt budget.
// A live run against the real CLI is opt-in: AGENTS_LIVE=1 node --test tests/agents-adapter.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ClaudeCliAdapter, toolsFor } from "../src/agents/adapters/claude-cli.ts";
import { scrubEnv } from "../src/agents/adapters/process.ts";
import { AdapterError, type RunRequest } from "../src/agents/adapters/types.ts";
import { readArtifact, saveArtifact } from "../src/agents/artifacts.ts";
import { buildPrompt, estimateTokens } from "../src/agents/prompt.ts";
import { taskSpec } from "../src/agents/protocol.ts";
import { createTask } from "../src/agents/store.ts";
import { approvedRepo, changedFiles, commitWork, createWorktree, diffAgainstBase, removeWorktree, WorktreeError } from "../src/agents/worktree.ts";
import { destroy, testApp } from "./helpers.ts";

const FAKE = path.join(import.meta.dirname, "fixtures", "fake-claude.mjs");
const spec = taskSpec.parse({ goal: "Fix add()", acceptance: ["add(1,2) is 3"], files: ["add.ts"] });

function fake(mode: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "fake-claude-"));
  const log = path.join(dir, "log.jsonl");
  const adapter = new ClaudeCliAdapter({
    command: [process.execPath, FAKE],
    env: { ...process.env, FAKE_MODE: mode, FAKE_LOG: log, ANTHROPIC_API_KEY: "sk-ant-should-not-leak-0000", OPENAI_API_KEY: "sk-leak-0000000000", CONTROL_PLANE_API_KEY: "cp-leak" },
  });
  const calls = () => readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; stdin: string; cwd: string; leaked: string[] });
  return { adapter, calls, dir };
}
const request = (cwd: string, extra: Partial<RunRequest> = {}): RunRequest => ({ taskId: "t1", kind: "implement", spec, cwd, timeoutMs: 20_000, maxTurns: 5, ...extra });

test("scrubEnv removes API keys, tokens and provider switches but keeps PATH and HOME", () => {
  const env = scrubEnv({ PATH: "/bin", HOME: "/h", ANTHROPIC_API_KEY: "x", ANTHROPIC_AUTH_TOKEN: "x", OPENAI_API_KEY: "x", CLAUDE_CODE_USE_BEDROCK: "1", CONTROL_PLANE_API_KEY: "x", MY_SECRET: "x", GEMINI_API_KEY: "x" });
  assert.deepEqual(Object.keys(env).sort(), ["CI", "GIT_TERMINAL_PROMPT", "HOME", "PATH"]);
});

test("adapter: sends the prompt on stdin, scrubs the environment, passes limits, and reports measured usage", async () => {
  const { adapter, calls, dir } = fake("ok");
  const out = await adapter.run(request(dir, { model: "haiku" }));
  const call = calls()[0]!;
  assert.deepEqual(call.leaked, []);
  assert.match(call.stdin, /Fix add\(\)/);
  assert.ok(!call.args.some((a) => a.includes("Fix add()")), "prompt must not be in argv");
  for (const flag of ["-p", "--output-format", "json", "--json-schema", "--max-turns", "5", "--model", "haiku", "acceptEdits"]) assert.ok(call.args.includes(flag), flag);
  assert.ok(!call.args.includes("--resume"));
  assert.match(call.args[call.args.indexOf("--allowedTools") + 1]!, /Edit/);
  assert.match(call.args[call.args.indexOf("--disallowedTools") + 1]!, /WebFetch/);
  assert.equal(out.report.outcome, "done");
  assert.equal(out.externalSessionId, "sess-1");
  assert.equal(out.model, "claude-test");
  assert.deepEqual(out.denied, ["Bash"]);
  assert.deepEqual(out.usage, { inputTokens: 10, outputTokens: 5, cacheReadTokens: 100, cacheWriteTokens: 20, provenance: "measured", costBasis: "list_equivalent", costMicros: 12_300 });
});

test("adapter: read-only kinds get no write tools and a deny-by-default mode; resume passes the session", async () => {
  for (const kind of ["review", "research", "summarize"] as const) assert.ok(!toolsFor(kind).some((t) => /Edit|Write|npm/.test(t)), kind);
  const { adapter, calls, dir } = fake("ok");
  await adapter.run(request(dir, { kind: "review", resumeSessionId: "sess-0" }));
  const call = calls()[0]!;
  assert.ok(call.args.includes("dontAsk"));
  assert.equal(call.args[call.args.indexOf("--resume") + 1], "sess-0");
  assert.ok(!/Edit|Write/.test(call.args[call.args.indexOf("--allowedTools") + 1]!));
});

test("adapter: failures are classified and carry usage; none of them is retryable", async () => {
  for (const [mode, kind] of [["autherror", "auth"], ["limit", "limit"], ["garbage", "crash"]] as const) {
    const { adapter, dir } = fake(mode);
    await assert.rejects(adapter.run(request(dir)), (e: unknown) => {
      assert.ok(e instanceof AdapterError);
      assert.equal(e.kind, kind);
      assert.equal(e.retryable, false);
      if (mode !== "garbage") assert.equal(e.usage?.provenance, "measured");
      return true;
    });
  }
});

test("adapter: running out of turns or returning no structured report is 'blocked', not success", async () => {
  const turns = await fake("maxturns").adapter.run(request(tmpdir()));
  assert.equal(turns.report.outcome, "blocked");
  assert.match(turns.report.summary, /5 turns/);
  const loose = await fake("nostructure").adapter.run(request(tmpdir()));
  assert.equal(loose.report.outcome, "blocked");
  assert.match(loose.report.summary, /No structured report/);
});

test("adapter: timeout and cancellation stop the process", async () => {
  const slow = fake("hang");
  const started = Date.now();
  await assert.rejects(slow.adapter.run(request(slow.dir, { timeoutMs: 700 })), (e: unknown) => e instanceof AdapterError && e.kind === "timeout");
  assert.ok(Date.now() - started < 10_000);
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 300);
  await assert.rejects(fake("hang").adapter.run(request(tmpdir(), { signal: abort.signal })), (e: unknown) => e instanceof AdapterError && e.kind === "cancelled");
  const early = new AbortController();
  early.abort();
  await assert.rejects(fake("ok").adapter.run(request(tmpdir(), { signal: early.signal })), /Cancelled/);
});

test("availability: subscription login is required; API-style logins and missing binaries are refused", async () => {
  assert.deepEqual(await fake("ok").adapter.available(), { ok: true, detail: "9.9.9 (Fake)", authentication: "subscription" });
  const api = await fake("console").adapter.available();
  assert.equal(api.ok, false);
  assert.equal(api.authentication, "per_token");
  assert.equal((await fake("loggedout").adapter.available()).ok, false);
  const missing = await new ClaudeCliAdapter({ command: ["definitely-not-a-binary-xyz"] }).available();
  assert.equal(missing.ok, false);
  assert.match(missing.detail, /not found/);
});

test("prompt: compact, and an attachment is cut to the context budget", () => {
  const small = taskSpec.parse({ goal: "g", limits: { contextTokens: 500 } });
  const prompt = buildPrompt("review", small, { label: "Diff", text: "x".repeat(50_000) });
  assert.ok(estimateTokens(prompt) <= 520, `${estimateTokens(prompt)} tokens`);
  assert.match(prompt, /truncated/);
  assert.match(prompt, /You did not write it/);
  assert.ok(!buildPrompt("implement", spec).includes("truncated"));
});

// ---- Worktrees: real git ----

function repo() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "wt-repo-")));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@t"); git("config", "user.name", "t");
  writeFileSync(path.join(root, "add.ts"), "export const add = (a: number, b: number) => a - b;\n");
  git("add", "."); git("commit", "-qm", "init");
  const dataDir = mkdtempSync(path.join(tmpdir(), "wt-data-"));
  return { root, git, dataDir, cleanup: () => { rmSync(root, { recursive: true, force: true }); rmSync(dataDir, { recursive: true, force: true }); } };
}

test("worktrees: two tasks work in isolation, the main checkout stays untouched, diffs include new files", async (t) => {
  const r = repo();
  t.after(r.cleanup);
  const a = await createWorktree({ repoRoot: r.root, dataDir: r.dataDir, taskId: "aaaaaaaa-1111" });
  const b = await createWorktree({ repoRoot: r.root, dataDir: r.dataDir, taskId: "bbbbbbbb-2222" });
  assert.equal(a.relativePath, "agent-worktrees/aaaaaaaa-1111");
  assert.notEqual(a.branch, b.branch);
  writeFileSync(path.join(a.absolutePath, "add.ts"), "export const add = (a: number, b: number) => a + b;\n");
  writeFileSync(path.join(a.absolutePath, "new.ts"), "export {};\n");
  writeFileSync(path.join(b.absolutePath, "add.ts"), "// b's change\n");
  assert.match(readFileSync(path.join(r.root, "add.ts"), "utf8"), /a - b/);
  assert.deepEqual((await changedFiles(a.absolutePath, a.baseCommit)).sort(), ["add.ts", "new.ts"]);
  const diff = await diffAgainstBase(a.absolutePath, a.baseCommit);
  assert.match(diff, /\+export const add .* a \+ b/);
  assert.match(diff, /new\.ts/);
  assert.doesNotMatch(await diffAgainstBase(b.absolutePath, b.baseCommit), /a \+ b/);
  const sha = await commitWork(a.absolutePath, "agent work");
  assert.ok(sha);
  assert.equal(await commitWork(a.absolutePath, "nothing"), undefined);
  await removeWorktree(r.root, a.absolutePath);
  assert.ok(!existsSync(a.absolutePath));
  assert.match(r.git("branch", "--list", a.branch), /agent\//, "the branch survives for the owner to merge");
  assert.equal(r.git("branch", "--show-current").trim(), "main");
  assert.equal(r.git("status", "--porcelain").trim(), "");
});

test("worktrees: only allowlisted repositories and sane task ids", async (t) => {
  const r = repo();
  t.after(r.cleanup);
  assert.ok(approvedRepo({ repos: ["."] }).length > 0);
  assert.throws(() => approvedRepo({ repos: ["."] }, ".."), WorktreeError);
  assert.throws(() => approvedRepo({ repos: ["."] }, "/etc"), WorktreeError);
  await assert.rejects(createWorktree({ repoRoot: r.root, dataDir: r.dataDir, taskId: "../../evil-id" }), WorktreeError);
  await assert.rejects(createWorktree({ repoRoot: r.root, dataDir: r.dataDir, taskId: "cccccccc-3333", baseRef: "no-such-ref" }), WorktreeError);
});

test("artifacts: stored as files with a hash, read back in slices", (t) => {
  const context = testApp();
  t.after(() => destroy(context));
  const db = context.app.llm.db;
  const task = createTask(db, { title: "a", kind: "implement", spec }, "ui");
  const ref = saveArtifact(db, context.dataDir, task.id, "diff", "d".repeat(100), "the diff");
  assert.equal(ref.bytes, 100);
  const slice = readArtifact(db, context.dataDir, ref.id, 10)!;
  assert.deepEqual([slice.text.length, slice.truncated], [10, true]);
  assert.equal(readArtifact(db, context.dataDir, "missing"), undefined);
  mkdirSync(path.join(context.dataDir, "x"), { recursive: true });
});

test("LIVE: the real Claude CLI fixes a bug in an isolated worktree", { skip: process.env.AGENTS_LIVE !== "1" }, async (t) => {
  const r = repo();
  t.after(r.cleanup);
  const wt = await createWorktree({ repoRoot: r.root, dataDir: r.dataDir, taskId: "live0000-0001" });
  const adapter = new ClaudeCliAdapter();
  const availability = await adapter.available();
  assert.equal(availability.ok, true, availability.detail);
  const live = taskSpec.parse({ goal: "add() in add.ts subtracts. Make it add.", acceptance: ["add(1,2) returns 3"], files: ["add.ts"] });
  const out = await adapter.run({ taskId: "live", kind: "implement", spec: live, cwd: wt.absolutePath, model: process.env.AGENTS_LIVE_MODEL ?? "haiku", timeoutMs: 180_000, maxTurns: 10 });
  console.log(JSON.stringify({ report: out.report, usage: out.usage, model: out.model, turns: out.turns, denied: out.denied }));
  assert.equal(out.report.outcome, "done");
  assert.deepEqual(await changedFiles(wt.absolutePath, wt.baseCommit), ["add.ts"]);
  assert.match(await diffAgainstBase(wt.absolutePath, wt.baseCommit), /\+export const add .* a \+ b/);
  assert.equal(out.usage.provenance, "measured");
  const review = await adapter.run({ taskId: "live-r", kind: "review", spec: taskSpec.parse({ goal: "Review the change.", acceptance: ["add returns a+b"] }), cwd: wt.absolutePath, model: "haiku", timeoutMs: 180_000, maxTurns: 8, attachment: { label: "Diff", text: await diffAgainstBase(wt.absolutePath, wt.baseCommit) } });
  console.log(JSON.stringify({ review: review.report }));
  assert.ok(review.report.review, "a review task returns a verdict");
  assert.equal(readFileSync(path.join(r.root, "add.ts"), "utf8").includes("a - b"), true, "main checkout untouched");
});
