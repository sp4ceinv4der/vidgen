// Phase 4: the agent tools through the real MCP SDK client over HTTP, against a live orchestrator with fake
// adapters and real git. Focus: what an external assistant must NOT be able to do.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq } from "drizzle-orm";
import { agentApprovals, agentTasks, jobs } from "../src/db/schema.ts";
import { DEFAULT_AGENTS_CONFIG } from "../src/agents/config.ts";
import { setAgentsConfig } from "../src/agents/config-write.ts";
import { decideApproval } from "../src/agents/decide.ts";
import { orchestratorState } from "../src/agents/status.ts";
import { createTask, getTask, transition } from "../src/agents/store.ts";
import { startMcpServer } from "../src/mcp/server.ts";
import { setMcpSettings, recentCalls } from "../src/mcp/settings.ts";
import { TOOLS, type ToolContext } from "../src/mcp/tools.ts";
import { ROOT_DIR } from "../src/paths.ts";
import { finished, messages, spec, until, world, type World } from "./fixtures/agents-world.ts";

const READ = ["list_agents", "get_agent_status", "list_tasks", "get_task_status", "get_task_result", "get_usage_report", "get_git_diff", "get_task_artifact"];
const ACTIONS = ["create_task", "dispatch_task", "request_revision", "cancel_task", "request_approval"];

async function mcp(w: World, t: TestContext) {
  const ctx: ToolContext = { db: w.db, dataDir: w.dataDir, root: w.root, planning: {} as never };
  const server = await startMcpServer(ctx, { port: 0 });
  const client = new Client({ name: "chatgpt-test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(server.url)));
  t.after(async () => { await client.close(); await server.close(); });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    const text = r.content[0]!.text;
    return { error: r.isError === true, text, json: (): any => JSON.parse(text) };
  };
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await call(name, args);
    assert.equal(r.error, false, `${name}: ${r.text}`);
    return r.json();
  };
  return { client, call, ok, ctx };
}

/** Runs the orchestrator in the background while `body` makes calls. */
async function live<T>(w: World, body: () => Promise<T>): Promise<T> {
  const stop = new AbortController();
  const running = w.orchestrator.run(stop.signal);
  try { return await body(); } finally { stop.abort(); await running; }
}
const wait = async (condition: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  assert.ok(condition(), "timed out waiting");
};
const base = { title: "Add feature", kind: "implement", goal: "Add feature.txt", acceptance: ["feature.txt exists"] };

test("the thirteen agent tools exist with accurate annotations, beside the original fourteen", async (t) => {
  const w = world(t);
  const { client } = await mcp(w, t);
  const tools = (await client.listTools()).tools;
  const by = new Map(tools.map((x) => [x.name, x]));
  assert.equal(tools.length, 27);
  for (const name of READ) assert.deepEqual(by.get(name)?.annotations && { r: by.get(name)!.annotations!.readOnlyHint, d: by.get(name)!.annotations!.destructiveHint, i: by.get(name)!.annotations!.idempotentHint, o: by.get(name)!.annotations!.openWorldHint }, { r: true, d: false, i: true, o: false }, name);
  for (const name of ACTIONS) {
    const a = by.get(name)!.annotations!;
    assert.deepEqual([a.readOnlyHint, a.destructiveHint, a.idempotentHint, a.openWorldHint], [false, name === "cancel_task", true, false], name);
  }
});

test("no tool can approve, merge, publish, deploy, run a shell, pick a paid fallback or change configuration", async (t) => {
  const w = world(t);
  const { client, call } = await mcp(w, t);
  const names = (await client.listTools()).tools.map((x) => x.name);
  assert.deepEqual(names.filter((n) => /approve|grant|merge|publish|deploy|shell|exec|run_command|bash|config|stop|resume|fallback/i.test(n)), []);
  // request_approval only knows 'dispatch'
  const task = createTask(w.db, { title: "t", kind: "implement", spec: spec() }, "chatgpt");
  for (const action of ["merge", "paid_fallback", "publish", "deploy", "budget"]) {
    const r = await call("request_approval", { task: task.id, action, reason: "please" });
    assert.equal(r.error, true, action);
  }
  assert.equal(w.db.select().from(agentApprovals).all().length, 0, "nothing was recorded");
  const schema = JSON.stringify((await client.listTools()).tools.find((x) => x.name === "request_approval")!.inputSchema);
  assert.match(schema, /"const":"dispatch"|"enum":\["dispatch"\]/);
});

/** Every repository file reachable from `roots` through relative imports, as repo-relative paths. */
function reach(roots: string[]): string[] {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const m of readFileSync(file, "utf8").matchAll(/(?:from|import\()\s*"(\.{1,2}\/[^"]+\.ts)"/g)) {
      const next = path.resolve(path.dirname(file), m[1]!);
      try { statSync(next); visit(next); } catch { /* not a file in the repository */ }
    }
  };
  roots.forEach(visit);
  return [...seen].map((f) => path.relative(ROOT_DIR, f).split(path.sep).join("/"));
}
const FORBIDDEN = ["src/agents/handoff.ts", "src/scriptwriting/import.ts", "src/agents/decide.ts", "src/agents/config-write.ts", "src/agents/orchestrator.ts", "src/agents/main.ts", "src/agents/cli.ts", "src/agents/worktree.ts", "src/agents/verify.ts", "src/server/ai-routes.ts"];

test("MCP code cannot reach the code that grants approvals, writes configuration, or runs agents (import graph)", () => {
  const dir = path.join(ROOT_DIR, "src", "mcp");
  const roots = readdirSync(dir).filter((n) => n.endsWith(".ts") && n !== "main.ts").map((n) => path.join(dir, n));
  const reached = reach(roots);
  assert.deepEqual(reached.filter((f) => FORBIDDEN.includes(f) || f.startsWith("src/agents/adapters/")), []);
  assert.ok(reached.includes("src/agents/requests.ts") && reached.includes("src/agents/store.ts"), "the walk sees what MCP legitimately uses");
  // The check can fail: the orchestrator, the studio routes and the CLI do reach the privileged modules.
  assert.ok(reach([path.join(ROOT_DIR, "src/agents/orchestrator.ts")]).includes("src/agents/config-write.ts"));
  assert.ok(reach([path.join(ROOT_DIR, "src/server/ai-routes.ts")]).includes("src/agents/decide.ts"));
});

test("create_task: validated, protected paths refused, repeated requests return the same task", async (t) => {
  const w = world(t);
  const { ok, call } = await mcp(w, t);
  const first = await ok("create_task", base);
  assert.equal(first.duplicate, false);
  assert.equal(first.task.status, "created");
  assert.match(first.next, /owner's approval/);
  const again = await ok("create_task", base);
  assert.equal(again.duplicate, true);
  assert.equal(again.task.id, first.task.id);
  const keyed1 = await ok("create_task", { ...base, title: "Keyed", goal: "Other", idempotencyKey: "k1" });
  const keyed2 = await ok("create_task", { ...base, title: "Keyed again", goal: "Different", idempotencyKey: "k1" });
  assert.equal(keyed2.task.id, keyed1.task.id);
  assert.notEqual(keyed1.task.id, first.task.id);
  assert.equal(w.db.select().from(agentTasks).all().length, 2);
  for (const bad of [{ files: [".env"] }, { files: ["documentary-data/secrets.json"] }, { files: ["../x"] }, { kind: "deploy" }, { goal: "" }]) {
    assert.equal((await call("create_task", { ...base, title: "Bad", goal: "g2", ...bad })).error, true, JSON.stringify(bad));
  }
  assert.equal(w.db.select().from(agentTasks).all().length, 2);
});

test("a failed identical task may be created again; a running one may not be duplicated", async (t) => {
  const w = world(t);
  const { ok } = await mcp(w, t);
  const first = await ok("create_task", base);
  transition(w.db, first.task.id, "created", "cancelled");
  const second = await ok("create_task", base);
  assert.equal(second.duplicate, false);
  assert.notEqual(second.task.id, first.task.id);
});

test("limits: too many open tasks and too many per hour are refused", async (t) => {
  const w = world(t, undefined, { remoteLimits: { maxOpen: 2, perHour: 3 } });
  const { call, ok } = await mcp(w, t);
  await ok("create_task", { ...base, goal: "a" });
  await ok("create_task", { ...base, goal: "b" });
  const third = await call("create_task", { ...base, goal: "c" });
  assert.equal(third.error, true);
  assert.match(third.text, /Too many open tasks/);
  const first = (await ok("list_tasks", {})).tasks[0].id;
  await ok("cancel_task", { task: first });
  await ok("create_task", { ...base, goal: "c" });
  const fourth = await call("create_task", { ...base, goal: "d" });
  assert.match(fourth.text, /Hourly limit|Too many open/);
});

test("provider, model and execution profile can be chosen; mismatches and disabled providers are refused", async (t) => {
  const w = world(t);
  const { ok, call } = await mcp(w, t);
  const pinned = await ok("create_task", { ...base, agent: "codex-cli", model: "gpt-x", profile: "edit" });
  const status = await ok("get_task_status", { task: pinned.task.id });
  assert.equal(status.agent, "codex-cli");
  assert.equal(status.model, "gpt-x");
  assert.equal(status.profile, "edit");
  assert.equal((await ok("get_task_status", { task: (await ok("create_task", { ...base, goal: "x" })).task.id })).profile, "edit_and_test", "implement defaults to edit_and_test");
  assert.equal((await ok("get_task_status", { task: (await ok("create_task", { ...base, kind: "research", goal: "y" })).task.id })).profile, "read_only");
  assert.match((await call("create_task", { ...base, kind: "research", goal: "z", profile: "edit" })).text, /not allowed for research/);
  assert.match((await call("create_task", { ...base, goal: "w", profile: "read_only" })).text, /not allowed for implement/);
  assert.match((await call("create_task", { ...base, goal: "v", agent: "openai-api" })).text, /not enabled/);
  assert.equal((await call("create_task", { ...base, goal: "u", profile: "shell" })).error, true, "there is no shell profile");
});

test("approval enforcement: remote coding waits for the owner; the assistant cannot release it; the owner can", async (t) => {
  const w = world(t);
  const { ok, call } = await mcp(w, t);
  await live(w, async () => {
    const created = await ok("create_task", base);
    const dispatched = await ok("dispatch_task", { task: created.task.id });
    assert.equal(dispatched.result, "approval_required");
    assert.ok(dispatched.approvalId);
    const asked = await ok("request_approval", { task: created.task.id, action: "dispatch", reason: "Needed for the demo" });
    assert.equal(asked.approvalId, dispatched.approvalId, "asking again returns the pending request");
    assert.equal((await ok("dispatch_task", { task: created.task.id })).approvalId, dispatched.approvalId);
    await new Promise((r) => setTimeout(r, 400));
    const waiting = await ok("get_task_status", { task: created.task.id });
    assert.equal(waiting.status, "created");
    assert.match(waiting.blocked, /owner to approve/);
    assert.equal(waiting.approvals[0].action, "dispatch");
    assert.equal(w.adapters["claude-cli"]!.calls.length, 0, "nothing ran");
    assert.equal(w.db.select().from(agentApprovals).all().length, 1);

    decideApproval(w.db, dispatched.approvalId, "granted", "ok");
    await wait(() => getTask(w.db, created.task.id)!.status === "succeeded");
    const result = await ok("get_task_result", { task: created.task.id });
    assert.deepEqual(result.filesChanged, ["feature.txt"]);
    assert.equal(result.outcome, "done");
    const late = await call("request_approval", { task: created.task.id, action: "dispatch", reason: "again" });
    assert.equal(late.error, true, "a finished task cannot be approved for running");
    assert.match(late.text, /Only a created task/);
  });
});

test("a task the owner created is also held when the assistant asks to run it; read-only kinds run without approval", async (t) => {
  const w = world(t);
  const { ok } = await mcp(w, t);
  await live(w, async () => {
    const mine = createTask(w.db, { title: "Owner's task", kind: "implement", spec: spec() }, "ui");
    assert.equal((await ok("dispatch_task", { task: mine.id })).result, "approval_required", "the rule keys on who asks to run it");
    const read = await ok("create_task", { ...base, kind: "research", title: "Look", goal: "Summarize README" });
    assert.equal((await ok("dispatch_task", { task: read.task.id })).result, "queued");
    await wait(() => getTask(w.db, read.task.id)!.status === "succeeded");
    assert.equal(getTask(w.db, mine.id)!.status, "created");
  });
});

test("dispatching twice, even at the same moment, queues exactly one job", async (t) => {
  const w = world(t, undefined, { dispatchApprovalKinds: [] });
  const { ok } = await mcp(w, t);
  const created = await ok("create_task", { ...base, kind: "research", goal: "dup" });
  const results = await Promise.all([ok("dispatch_task", { task: created.task.id }), ok("dispatch_task", { task: created.task.id }), ok("dispatch_task", { task: created.task.id })]);
  assert.deepEqual(results.map((r) => r.result).sort(), ["already_dispatched", "already_dispatched", "queued"]);
  assert.equal(w.db.select().from(jobs).all().length, 1);
  assert.equal((await ok("dispatch_task", { task: created.task.id })).result, "already_dispatched");
});

test("invalid transitions are refused with a reason, not applied", async (t) => {
  const w = world(t, undefined, { dispatchApprovalKinds: [] });
  const { ok, call } = await mcp(w, t);
  await live(w, async () => {
    const created = await ok("create_task", { ...base, kind: "research", goal: "trans" });
    assert.match((await call("request_revision", { task: created.task.id, feedback: "more" })).text, /finished/);
    assert.equal((await ok("get_task_result", { task: created.task.id })).available, false);
    await ok("dispatch_task", { task: created.task.id });
    await wait(() => getTask(w.db, created.task.id)!.status === "succeeded");
    assert.equal((await ok("dispatch_task", { task: created.task.id })).result, "already_dispatched");
    const cancelled = await ok("cancel_task", { task: created.task.id });
    assert.equal(cancelled.cancelled, false);
    assert.match(cancelled.message, /already finished/);
    assert.equal(getTask(w.db, created.task.id)!.status, "succeeded");
    assert.match((await call("get_task_status", { task: "00000000-0000-4000-8000-000000000000" })).text, /Unknown task/);
    assert.equal((await call("get_task_status", { task: "not-an-id" })).error, true);
    assert.match((await call("get_task_artifact", { artifact: "00000000-0000-4000-8000-000000000000" })).text, /Unknown artifact/);
    assert.match((await call("get_git_diff", { task: created.task.id })).text + "", /./);
    assert.equal((await ok("get_git_diff", { task: created.task.id })).available, false, "a research task has no diff");
  });
});

test("revision: builds on the previous branch, asking twice returns the same round, the round limit holds", async (t) => {
  const w = world(t, undefined, { dispatchApprovalKinds: [], maxIterations: 2 });
  const { ok, call } = await mcp(w, t);
  await live(w, async () => {
    const created = await ok("create_task", base);
    await ok("dispatch_task", { task: created.task.id });
    await wait(() => getTask(w.db, created.task.id)!.status === "succeeded");
    const r1 = await ok("request_revision", { task: created.task.id, feedback: "Handle empty input" });
    assert.equal(r1.duplicate, false);
    const r2 = await ok("request_revision", { task: created.task.id, feedback: "Handle empty input" });
    assert.equal(r2.duplicate, true);
    assert.equal(r2.task.id, r1.task.id);
    assert.equal(r1.task.status, "created", "not started until dispatched");
    await ok("dispatch_task", { task: r1.task.id });
    await wait(() => getTask(w.db, r1.task.id)!.status === "succeeded");
    assert.equal(w.adapters["claude-cli"]!.seenFiles[1]!["feature.txt"], true, "the revision started from the first branch");
    assert.match((await call("request_revision", { task: r1.task.id, feedback: "again" })).text, /limit/);
  });
});

test("status, results, diff, artifacts and lists are compact and paged", async (t) => {
  const w = world(t, { "claude-cli": { edit: (cwd) => { for (let i = 0; i < 5; i++) writeFileSync(path.join(cwd, `f${i}.txt`), `line ${i}\n`.repeat(40)); }, summary: "Done. key sk-abcdefghijklmnop1234 leaked" }, "codex-cli": {} }, { dispatchApprovalKinds: [] });
  const { ok, call } = await mcp(w, t);
  await live(w, async () => {
    const a = await ok("create_task", { ...base, goal: "files" });
    await ok("dispatch_task", { task: a.task.id });
    await wait(() => getTask(w.db, a.task.id)!.status === "succeeded");

    const page1 = await ok("get_task_result", { task: a.task.id, limit: 2 });
    assert.equal(page1.filesChanged.length, 2);
    assert.equal(page1.filesTotal, 5);
    assert.equal(page1.filesNextOffset, 2);
    const page3 = await ok("get_task_result", { task: a.task.id, limit: 2, offset: 4 });
    assert.deepEqual([page3.filesChanged.length, page3.filesNextOffset], [1, null]);
    assert.ok(!page1.summary.includes("sk-abcdefghij"), "secrets are redacted");

    const diff1 = await ok("get_git_diff", { task: a.task.id, maxChars: 600 });
    assert.equal(diff1.fileCount, 5);
    assert.equal(diff1.files[0].additions, 40);
    assert.equal(diff1.text.length, 600);
    assert.equal(diff1.nextOffset, 600);
    let text = diff1.text;
    let next: number | null = diff1.nextOffset;
    while (next !== null) { const p = await ok("get_git_diff", { task: a.task.id, offset: next, maxChars: 4000 }); text += p.text; next = p.nextOffset; }
    assert.equal((text.match(/^diff --git/gm) ?? []).length, 5);
    const one = await ok("get_git_diff", { task: a.task.id, file: "f3.txt" });
    assert.match(one.text, /f3\.txt/);
    assert.ok(!one.text.includes("f2.txt"));
    assert.equal((await call("get_git_diff", { task: a.task.id, file: "nope.txt" })).error, true);

    const artifact = page1.artifacts[0];
    const slice = await ok("get_task_artifact", { artifact: artifact.id, maxChars: 500 });
    assert.equal(slice.kind, "diff");
    assert.equal(slice.nextOffset, 500);

    for (let i = 0; i < 4; i++) await ok("create_task", { ...base, kind: "research", goal: `list ${i}` });
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const p = await ok("list_tasks", { limit: 2, ...(cursor && { cursor }) });
      seen.push(...p.tasks.map((x: { id: string }) => x.id));
      cursor = p.nextCursor ?? undefined;
    } while (cursor);
    assert.equal(seen.length, 5);
    assert.equal(new Set(seen).size, 5, "no task appears twice across pages");
    assert.equal((await ok("list_tasks", { status: ["succeeded"] })).tasks.length, 1);
    assert.equal((await call("list_tasks", { cursor: "garbage" })).error, true);
    const status = await ok("get_task_status", { task: a.task.id, messages: 3 });
    assert.ok(status.log.length <= 3);
    assert.ok(JSON.stringify(status).length < 3_000, "status stays small");
  });
});

test("usage report separates measured, billed and list-equivalent", async (t) => {
  const w = world(t, undefined, { dispatchApprovalKinds: [] });
  const { ok } = await mcp(w, t);
  await live(w, async () => {
    const a = await ok("create_task", { ...base, kind: "research", goal: "usage" });
    await ok("dispatch_task", { task: a.task.id });
    await wait(() => getTask(w.db, a.task.id)!.status === "succeeded");
    const report = await ok("get_usage_report", { days: 1 });
    assert.equal(report.groups[0].provenance, "measured");
    assert.equal(report.groups[0].costBasis, "list_equivalent");
    assert.equal(report.billedUsd, 0);
    assert.equal(report.listEquivalentUsd, 0.001);
    assert.equal(report.paidToday.dailyLimitUsd, 0);
    assert.match(report.quota, /not reported/);
    assert.equal((await ok("get_usage_report", { task: a.task.id })).groups.length, 1);
  });
});

test("orchestrator visibility: heartbeat, workers, adapters and blocked reasons", async (t) => {
  const w = world(t, { "claude-cli": {}, "codex-cli": { available: false } }, { dispatchApprovalKinds: [] });
  const { ok } = await mcp(w, t);

  // Nothing running yet: the assistant is told how to get help.
  const before = await ok("get_agent_status", {});
  assert.equal(before.orchestrator.running, false);
  assert.match(before.hint, /npm run agents/);
  const waiting = await ok("create_task", { ...base, kind: "research", goal: "queued" });
  await ok("dispatch_task", { task: waiting.task.id });
  assert.match((await ok("get_task_status", { task: waiting.task.id })).blocked, /orchestrator is not running/);
  assert.equal((await ok("list_agents", {})).orchestratorRunning, false);

  await live(w, async () => {
    await w.orchestrator.refreshAvailability();
    await wait(() => orchestratorState(w.db).running);
    const status = await ok("get_agent_status", { agent: "codex-cli" });
    assert.equal(status.orchestrator.running, true);
    assert.equal(status.orchestrator.workers.configured, 2);
    assert.equal(status.orchestrator.adapters["claude-cli"].available, true);
    assert.equal(status.orchestrator.adapters["codex-cli"].available, false);
    assert.equal(status.agent.available, false);
    assert.equal(status.hint, undefined);
    const agents = await ok("list_agents", {});
    assert.equal(agents.agents.find((x: { id: string }) => x.id === "claude-cli").available, true);
    assert.equal(agents.agents.find((x: { id: string }) => x.id === "codex-cli").available, false);
    assert.equal(agents.agents.find((x: { id: string }) => x.id === "anthropic-api").enabled, false);
    assert.ok(agents.routing.length > 0);
    await wait(() => getTask(w.db, waiting.task.id)!.status === "succeeded");
  });

  // A prerequisite that is not done explains itself.
  const first = await ok("create_task", { ...base, kind: "research", goal: "first" });
  const second = await ok("create_task", { ...base, kind: "research", goal: "second", dependsOn: [first.task.id] });
  await ok("dispatch_task", { task: second.task.id });
  assert.match((await ok("get_task_status", { task: second.task.id })).blocked, /Waiting for 1 prerequisite/);
});

test("emergency stop: dispatch is refused, creation warns, status shows it, and no tool can clear it", async (t) => {
  const w = world(t, undefined, { dispatchApprovalKinds: [] });
  const { ok, call, client } = await mcp(w, t);
  const created = await ok("create_task", { ...base, kind: "research", goal: "stopped" });
  setAgentsConfig(w.db, { emergencyStop: true });
  const refused = await call("dispatch_task", { task: created.task.id });
  assert.equal(refused.error, true);
  assert.match(refused.text, /Emergency stop is on/);
  assert.equal(getTask(w.db, created.task.id)!.status, "created");
  const warned = await ok("create_task", { ...base, kind: "research", goal: "after stop" });
  assert.match(warned.warning, /Emergency stop/);
  assert.equal((await ok("get_agent_status", {})).orchestrator.emergencyStop, true);
  const names = (await client.listTools()).tools.map((x) => x.name);
  assert.ok(!names.some((n) => /resume|stop/.test(n)));
  assert.equal((await call("get_agent_status", { emergencyStop: false })).json().orchestrator.emergencyStop, true, "extra arguments change nothing");
});

test("a paid provider chosen through MCP never runs without the owner, and MCP cannot grant it", async (t) => {
  const w = world(t, { "claude-cli": { available: false }, "anthropic-api": { billing: "per_token" } },
    { dispatchApprovalKinds: [], agents: { ...DEFAULT_AGENTS_CONFIG.agents, "anthropic-api": { enabled: true, model: "m", billing: "per_token", options: {} } } });
  const { ok, call } = await mcp(w, t);
  await live(w, async () => {
    const created = await ok("create_task", { ...base, kind: "research", goal: "paid", agent: "anthropic-api" });
    await ok("dispatch_task", { task: created.task.id });
    await wait(() => w.db.select().from(agentApprovals).all().length === 1);
    assert.equal(w.db.select().from(agentApprovals).get()!.action, "paid_fallback");
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(w.adapters["anthropic-api"]!.calls.length, 0);
    assert.match((await ok("get_task_status", { task: created.task.id })).blocked, /owner to approve a paid/);
    await call("request_approval", { task: created.task.id, action: "dispatch", reason: "please" });
    assert.equal(w.db.select().from(agentApprovals).all().filter((a) => a.status === "granted").length, 0, "nothing the assistant can call grants anything");
    assert.equal(w.adapters["anthropic-api"]!.calls.length, 0);
  });
});

test("action tools can be switched off together; reads stay; refusals are logged", async (t) => {
  const w = world(t);
  const { client, call, ctx } = await mcp(w, t);
  setMcpSettings(w.db, { actionsEnabled: false });
  const names = (await client.listTools()).tools.map((x) => x.name);
  assert.equal(names.length, 22);
  for (const a of ACTIONS) assert.ok(!names.includes(a), a);
  for (const r of READ) assert.ok(names.includes(r), r);
  const refused = await call("create_task", base).catch((e: Error) => ({ text: e.message, error: true }));
  assert.equal(refused.error, true);
  assert.equal(w.db.select().from(agentTasks).all().length, 0);
  assert.equal(recentCalls(ctx.db, 1)[0]!.status, "disabled");
  assert.match(recentCalls(ctx.db, 1)[0]!.error ?? "", /Action tools switched off/);
  setMcpSettings(w.db, { actionsEnabled: true });
  assert.equal((await client.listTools()).tools.length, 27);
});

test("every answer fits the assistant's budget, and secrets in the tool log are redacted", async (t) => {
  const w = world(t, undefined, { dispatchApprovalKinds: [] });
  const { ok, ctx } = await mcp(w, t);
  await ok("create_task", { ...base, kind: "research", goal: "Use key sk-abcdefghijklmnop1234 to read" });
  const logged = recentCalls(ctx.db, 1)[0]!;
  assert.ok(!logged.args.includes("sk-abcdefghij"));
  for (const name of ["list_agents", "get_agent_status", "list_tasks", "get_usage_report"]) assert.ok(Buffer.byteLength(JSON.stringify(await ok(name, {}))) < 6_000, name);
  assert.equal(TOOLS.filter((x) => x.group === "agents").length, 13);
});
