import { studioLifecycle } from "../studio/lifecycle.ts";
// `npm run agents`: the orchestrator process. Separate from the studio so a crash in one never stops the other.
// Uses the same database and job queue; claims only "agent.task" jobs.
import { openDatabase } from "../db/client.ts";
import { JobQueue } from "../jobs/queue.ts";
import { resolveDataDir } from "../paths.ts";
import { ClaudeCliAdapter } from "./adapters/claude-cli.ts";
import { CodexCliAdapter } from "./adapters/codex-cli.ts";
import type { AgentAdapter } from "./adapters/types.ts";
import { getAgentsConfig } from "./config.ts";
import { Orchestrator } from "./orchestrator.ts";
import type { AgentId } from "./protocol.ts";
import { HEARTBEAT_ALIVE_MS, readHeartbeat } from "./status.ts";
import { approvedRepo } from "./worktree.ts";

const dataDir = resolveDataDir();
const db = openDatabase(dataDir);
const managed = studioLifecycle();
const previous = managed ? readHeartbeat(db) : null;
if (previous && Date.now() - previous.heartbeatAt < HEARTBEAT_ALIVE_MS) {
  // A clean managed shutdown clears its heartbeat. An unclean one expires naturally.
  console.error("An agent orchestrator heartbeat is still fresh. Stop the manual instance and wait for it to expire.");
  db.$client.close();
  throw new Error("Agent orchestrator already active");
}
const config = getAgentsConfig(db);
const repoRoot = approvedRepo(config);

// Add an adapter here when it exists. Only the ones listed are ever considered by the router.
const adapters: Partial<Record<AgentId, AgentAdapter>> = { "claude-cli": new ClaudeCliAdapter(), "codex-cli": new CodexCliAdapter() };

const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
for (const [id, adapter] of Object.entries(adapters)) {
  const a = await adapter.available();
  log(`${id}: ${a.ok ? "ready" : "NOT available"} (${a.detail})`);
}
log(`Repository: ${repoRoot}`);
log(`Workers: ${config.maxConcurrency} (change in settings), paid fallback: off${config.emergencyStop ? ", EMERGENCY STOP IS ON" : ""}`);

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { log("Stopping; running tasks resume on the next start."); stop.abort(); });

const orchestrator = new Orchestrator({ db, dataDir, repoRoot, adapters, queue: new JobQueue(db), log,
  macosNotifications: process.env.FLIBUSTIER_MACOS_NOTIFICATIONS === "1",
});
await orchestrator.refreshAvailability();
managed?.ready();
await orchestrator.run(managed?.stop.signal ?? stop.signal);
if (managed) orchestrator.clearHeartbeat();
db.$client.close();
