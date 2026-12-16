// Read-only questions about the orchestrator and why a task is not moving. Used by the MCP tools and the studio.
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { agentApprovals, settings } from "../db/schema.ts";
import { getAgentsConfig } from "./config.ts";
import type { AgentId, TaskSpec } from "./protocol.ts";
import { approvalFor, codeDependencies, dependenciesOf, hasDispatchIntent, isApproved, readiness, type AgentTask } from "./store.ts";

/** The orchestrator rewrites its heartbeat every couple of seconds; older than this means it is not running. */
export const HEARTBEAT_ALIVE_MS = 15_000;
export const START_AGENTS = "npm run agents";

export interface Heartbeat {
  pid: number;
  startedAt: number;
  heartbeatAt: number;
  active: number;
  adapters: Partial<Record<AgentId, { ok: boolean; detail: string; checkedAt: number }>>;
}

export function readHeartbeat(db: Db): Heartbeat | null {
  const value = db.select().from(settings).where(eq(settings.key, "agents-status")).get()?.value as Partial<Heartbeat> | undefined;
  if (!value || typeof value.heartbeatAt !== "number") return null;
  return { pid: value.pid ?? 0, startedAt: value.startedAt ?? value.heartbeatAt, heartbeatAt: value.heartbeatAt, active: value.active ?? 0, adapters: value.adapters ?? {} };
}

export function orchestratorState(db: Db, now = Date.now()) {
  const beat = readHeartbeat(db);
  const config = getAgentsConfig(db);
  const running = !!beat && now - beat.heartbeatAt < HEARTBEAT_ALIVE_MS;
  return {
    running,
    pid: running ? beat!.pid : null,
    startedAt: running ? new Date(beat!.startedAt).toISOString() : null,
    heartbeatAgeSec: beat ? Math.round((now - beat.heartbeatAt) / 1000) : null,
    workers: { configured: config.maxConcurrency, active: running ? beat!.active : 0 },
    emergencyStop: config.emergencyStop,
    adapters: Object.fromEntries(Object.entries(beat?.adapters ?? {}).map(([id, a]) => [id, { available: a!.ok, detail: a!.detail, checkedAt: new Date(a!.checkedAt).toISOString() }])),
    start: running ? null : START_AGENTS,
  };
}

/** Why a task is not progressing, in words the owner or an assistant can act on. Null when it simply is progressing. */
export function blockedReason(db: Db, task: AgentTask, state = orchestratorState(db)): string | null {
  const approvals = db.select().from(agentApprovals).where(and(eq(agentApprovals.taskId, task.id), eq(agentApprovals.status, "pending"))).all();
  const pending = (action: string) => approvals.find((a) => a.action === action);
  if (task.status === "created") {
    if (pending("dispatch")) return "Waiting for the owner to approve running this task in the studio.";
    if (approvalFor(db, task.id, "dispatch")?.status === "denied") return "The owner denied dispatch.";
    if (hasDispatchIntent(db, task.id) || isApproved(db, task.id, "dispatch")) {
      if (state.emergencyStop) return "Emergency stop is on.";
      const ready = readiness(db, task.id);
      if (ready === "blocked") return "A prerequisite task failed or was cancelled.";
      if (ready === "waiting") {
        const open = dependenciesOf(db, task.id).filter((d) => d.status !== "succeeded");
        return `Waiting for ${open.length} prerequisite task${open.length === 1 ? "" : "s"}: ${open.map((d) => d.id.slice(0, 8)).join(", ")}`;
      }
      if (codeDependencies(db, task).length && !(task.spec as TaskSpec).mergedBase) return "Waiting for the owner to confirm a verified merged baseline.";
      return state.running ? "Waiting for dispatch reconciliation." : `Start the orchestrator with: ${START_AGENTS}`;
    }
    return "Created but not dispatched. Call dispatch_task.";
  }
  if (task.status === "queued") {
    if (state.emergencyStop) return "Emergency stop is on; nothing starts until the owner resumes.";
    if (!state.running) return `The orchestrator is not running. The owner must start it with: ${START_AGENTS}`;
    if (pending("paid_fallback")) return "Waiting for the owner to approve a paid (per-token) agent. This is never automatic.";
    const ready = readiness(db, task.id);
    if (ready === "blocked") return "A prerequisite task failed or was cancelled; this task will be failed.";
    if (ready === "waiting") {
      const open = dependenciesOf(db, task.id).filter((d) => d.status !== "succeeded");
      return `Waiting for ${open.length} prerequisite task${open.length === 1 ? "" : "s"}: ${open.map((d) => d.id.slice(0, 8)).join(", ")}`;
    }
    const down = Object.entries(state.adapters).filter(([, a]) => !a.available).map(([id, a]) => `${id}: ${a.detail}`);
    if (down.length && !Object.values(state.adapters).some((a) => a.available)) return `No agent is available (${down.join("; ")}).`;
    return state.workers.active >= state.workers.configured ? "Waiting for a free worker." : null;
  }
  if (task.status === "succeeded" && pending("merge")) return "Review passed. Waiting for the owner to review and merge the branch (never done by an assistant).";
  return null;
}

export const openApprovals = (db: Db, taskIds: string[]) =>
  taskIds.length ? db.select().from(agentApprovals).where(and(inArray(agentApprovals.taskId, taskIds), eq(agentApprovals.status, "pending"))).all() : [];
