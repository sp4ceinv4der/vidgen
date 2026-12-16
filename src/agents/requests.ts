// Requests that start, stop or extend work. The orchestrator, the CLI and the MCP server all go through these, so
// the rules (approval for remote coding, emergency stop, no duplicates) are written once. Nothing here grants an
// approval, changes configuration or merges anything.
import { and, eq, ne } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { agentTasks } from "../db/schema.ts";
import type { JobQueue } from "../jobs/queue.ts";
import { getAgentsConfig } from "./config.ts";
import { isTerminal, type TaskSpec, type TaskStatus } from "./protocol.ts";
import { addMessage, approvalFor, codeDependencies, dependenciesOf, getTask, hasDispatchIntent, readiness, taskCompletion, requestApproval, requestRevision, TaskError, transition, updateTask, type AgentTask, type Requester } from "./store.ts";

export const AGENT_JOB = "agent.task";
/** Restarts the orchestrator survives per task without using up its configured retries. */
export const CRASH_ALLOWANCE = 3;

export type DispatchResult =
  | { state: "queued" }
  | { state: "waiting" | "blocked"; reason: string }
  | { state: "approval_required"; approvalId: string }
  /** Already queued, running or finished: dispatching twice is harmless. */
  | { state: "already"; status: TaskStatus };

/**
 * Queues a created task. `by` is who is asking for it to run, not who created it: a remote (ChatGPT) request to run
 * coding waits for the owner's approval even when the owner created the task.
 */
export function dispatch(db: Db, queue: JobQueue, taskId: string, by: Requester): DispatchResult {
  return db.transaction(() => dispatchInTransaction(db, queue, taskId, by), { behavior: "immediate" });
}

function dispatchInTransaction(db: Db, queue: JobQueue, taskId: string, by: Requester): DispatchResult {
  const task = getTask(db, taskId);
  if (!task) throw new TaskError("Unknown task.");
  if (task.status !== "created") return { state: "already", status: task.status };
  const config = getAgentsConfig(db);
  if (config.emergencyStop) throw new TaskError("Emergency stop is on. The owner must resume the orchestrator first.");
  const approvalStatus = approvalFor(db, taskId, "dispatch")?.status;
  if (approvalStatus === "denied") return { state: "blocked", reason: "The owner denied dispatch." };
  if (approvalStatus === "pending" || ((by === "chatgpt" || task.requestedBy === "chatgpt") &&
      config.dispatchApprovalKinds.includes(task.kind) && approvalStatus !== "granted")) {
    const approval = requestApproval(db, taskId, "dispatch", `Run ${task.kind} task "${task.title}"`, "chatgpt");
    return { state: "approval_required", approvalId: approval.id };
  }
  if (!hasDispatchIntent(db, taskId)) addMessage(db, taskId, by, "dispatch_requested", "Dispatch requested.");
  const ready = readiness(db, taskId);
  if (ready === "blocked") {
    const reason = "A task it depends on failed or was cancelled.";
    transition(db, taskId, "created", "failed", { error: reason });
    return { state: "blocked", reason };
  }
  if (ready === "waiting" || dependenciesOf(db, taskId).some((dep) => taskCompletion(db, dep.id)?.status !== "succeeded")) {
    return { state: "waiting", reason: "Waiting for prerequisite completion." };
  }
  const spec = task.spec as TaskSpec;
  if (codeDependencies(db, task).length && !spec.mergedBase) {
    return { state: "waiting", reason: "Waiting for the owner to confirm a verified merged baseline." };
  }
  // Two concurrent dispatches: only one wins the created -> queued move; the other sees `already`.
  if (!transition(db, taskId, "created", "queued")) return { state: "already", status: getTask(db, taskId)!.status };
  const job = queue.enqueue(AGENT_JOB, { taskId }, { idempotencyKey: `agent:${taskId}`, maxAttempts: config.maxRetries + 1 + CRASH_ALLOWANCE });
  updateTask(db, taskId, { jobId: job.id });
  addMessage(db, taskId, "router", "queued", `Queued as job ${job.id.slice(0, 8)}`);
  return { state: "queued" };
}

export function cancel(db: Db, queue: JobQueue, taskId: string, actor = "owner"): boolean {
  const task = getTask(db, taskId);
  if (!task || isTerminal(task.status)) return false;
  const moved = transition(db, taskId, task.status, "cancelled", { error: "Cancelled." });
  if (task.jobId) queue.cancel(task.jobId);
  if (moved) addMessage(db, taskId, actor, "cancelled", "Cancelled");
  return !!moved;
}

/**
 * Creates the next round of a finished task, starting from its branch. Asking twice returns the round that already
 * exists. The new task still has to be dispatched (and approved, when a remote requester asked for coding).
 */
export function revise(db: Db, taskId: string, feedback: string, by: Requester): { task: AgentTask; duplicate: boolean } {
  const existing = db.select().from(agentTasks).where(and(eq(agentTasks.parentId, taskId), ne(agentTasks.status, "cancelled"))).get();
  if (existing) return { task: existing, duplicate: true };
  const base = getTask(db, taskId);
  const revision = requestRevision(db, taskId, feedback, by);
  updateTask(db, revision.id, { spec: { ...(revision.spec as TaskSpec), baseRef: base?.branch ?? undefined } });
  return { task: getTask(db, revision.id)!, duplicate: false };
}
