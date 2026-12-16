// Shared harness for agent tests: a real git repository, a real SQLite database and queue, scriptable fake adapters.
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { eq } from "drizzle-orm";
import { openDatabase } from "../../src/db/client.ts";
import { agentMessages } from "../../src/db/schema.ts";
import { DEFAULT_AGENTS_CONFIG } from "../../src/agents/config.ts";
import { setAgentsConfig } from "../../src/agents/config-write.ts";
import { Orchestrator } from "../../src/agents/orchestrator.ts";
import { taskSpec, type AgentId } from "../../src/agents/protocol.ts";
import { getTask } from "../../src/agents/store.ts";
import { JobQueue } from "../../src/jobs/queue.ts";
import { FakeAdapter, type FakeOptions } from "./fake-adapter.ts";

export const spec = (goal = "Add feature.txt", extra: Record<string, unknown> = {}) => taskSpec.parse({ goal, acceptance: ["feature.txt exists"], ...extra });

export function world(t: TestContext, adapterSetup: Partial<Record<AgentId, FakeOptions>> = { "claude-cli": {}, "codex-cli": {} }, config: Partial<typeof DEFAULT_AGENTS_CONFIG> = {}) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "orc-repo-")));
  const dataDir = mkdtempSync(path.join(tmpdir(), "orc-data-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@t"); git("config", "user.name", "t");
  writeFileSync(path.join(root, "README.md"), "hello\n");
  git("add", "."); git("commit", "-qm", "init");
  const db = openDatabase(dataDir);
  setAgentsConfig(db, { maxRetries: 0, ...config });
  const queue = new JobQueue(db);
  const adapters = Object.fromEntries(Object.entries(adapterSetup).map(([id, o]) => [id, new FakeAdapter(id as AgentId, o)])) as Partial<Record<AgentId, FakeAdapter>>;
  const orchestrator = new Orchestrator({ db, dataDir, repoRoot: root, adapters, queue, pollMs: 15, cancelPollMs: 15 });
  t.after(() => { db.$client.close(); rmSync(root, { recursive: true, force: true }); rmSync(dataDir, { recursive: true, force: true }); });
  return { root, dataDir, git, db, queue, adapters, orchestrator };
}
export type World = ReturnType<typeof world>;

/** Runs the orchestrator until `done()` holds (or a timeout), then stops it cleanly. */
export async function until(w: World, done: () => boolean, ms = 15_000) {
  const stop = new AbortController();
  const running = w.orchestrator.run(stop.signal);
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
  const reached = done();
  stop.abort();
  await running;
  return reached;
}
export const statusOf = (w: World, id: string) => getTask(w.db, id)!.status;
export const messages = (w: World, id: string) => w.db.select().from(agentMessages).where(eq(agentMessages.taskId, id)).all().map((m) => `${m.type}: ${m.body}`);
export const finished = (w: World, ...ids: string[]) => () => ids.every((id) => ["succeeded", "failed", "cancelled"].includes(statusOf(w, id)));

