// Persistence for tasks, dependencies, messages, usage and approval *requests*. This is the only agents
// module the MCP server may import. Granting approvals lives in decide.ts and is reachable from the UI only.
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { agentApprovals, agentMessages, agentTaskDeps, agentTasks, agentUsage } from "../db/schema.ts";
import { getAgentsConfig } from "./config.ts";
import {
  ALWAYS_APPROVE, createTaskInput, profileAllowed, isTerminal, taskResult, taskSpec, TRANSITIONS, usage as usageSchema,
  type ApprovalAction, type CreateTaskInput, type TaskResult, type TaskSpec, type TaskStatus, type Usage,
} from "./protocol.ts";

export type AgentTask = typeof agentTasks.$inferSelect;
export class TaskError extends Error {}

export type Requester = "chatgpt" | "ui" | "cli" | "agent";

const now = () => Date.now();

export function addMessage(db: Db, taskId: string, actor: string, type: string, body: string) {
  db.insert(agentMessages).values({ taskId, actor, type, body: body.slice(0, 1_000), createdAt: now() }).run();
}

/** Validates the request, checks dependencies, and stores a task in `created`. Nothing runs yet. */
export function createTask(db: Db, raw: CreateTaskInput, requestedBy: Requester): AgentTask {
  const input = createTaskInput.parse(raw);
  const spec = taskSpec.parse({ ...input.spec, effort: input.effort ?? input.spec.effort, mergedBase: undefined });
  return db.transaction(() => {
    if (input.idempotencyKey) {
      const existing = db.select().from(agentTasks).where(eq(agentTasks.idempotencyKey, input.idempotencyKey)).get();
      if (existing) return existing;
    }
    const wanted = [...new Set([...input.dependsOn, ...(input.reviewOf ? [input.reviewOf] : [])])];
    const found = wanted.length ? db.select({ id: agentTasks.id }).from(agentTasks).where(inArray(agentTasks.id, wanted)).all() : [];
    const missing = wanted.filter((id) => !found.some((f) => f.id === id));
    if (missing.length) throw new TaskError(`Unknown task: ${missing.join(", ")}`);
    if (input.kind === "review" && !input.reviewOf) throw new TaskError("A review task must name the task it reviews (reviewOf).");
    if (input.kind !== "review" && input.reviewOf) throw new TaskError("Only review tasks can use reviewOf.");
    if (spec.profile && !profileAllowed(input.kind, spec.profile)) {
      throw new TaskError(`Profile ${spec.profile} is not allowed for ${input.kind} tasks (only implement tasks may edit; the rest are read_only).`);
    }
    if (input.agent && !getAgentsConfig(db).agents[input.agent]?.enabled) throw new TaskError(`Agent ${input.agent} is not enabled.`);

    const id = randomUUID();
    const t = now();
    const task = db.insert(agentTasks).values({
      id, title: input.title, kind: input.kind, complexity: input.complexity, status: "created", spec,
      agent: input.agent ?? null, model: input.model ?? null, reviewOf: input.reviewOf ?? null,
      requestedBy, idempotencyKey: input.idempotencyKey, createdAt: t, updatedAt: t,
    }).returning().get();
    // A new task has no dependents yet, so these edges cannot form a cycle.
    for (const dep of wanted) db.insert(agentTaskDeps).values({ taskId: id, dependsOnId: dep }).run();
    addMessage(db, id, requestedBy, "created", input.title);
    return task;
  }, { behavior: "immediate" });
}

/** Plain field updates that are not status moves (routing choice, worktree, session). */
export function updateTask(db: Db, id: string, patch: Partial<Pick<AgentTask, "agent" | "model" | "effort" | "billing" | "jobId" | "sessionId" | "worktreePath" | "branch" | "baseCommit" | "error" | "spec">>) {
  return db.update(agentTasks).set({ ...patch, updatedAt: now() }).where(eq(agentTasks.id, id)).returning().get();
}

export const getTask = (db: Db, id: string) => db.select().from(agentTasks).where(eq(agentTasks.id, id)).get();

export function listTasks(db: Db, filter: { status?: TaskStatus[]; limit?: number } = {}) {
  const q = db.select().from(agentTasks);
  return (filter.status?.length ? q.where(inArray(agentTasks.status, filter.status)) : q)
    .orderBy(desc(agentTasks.createdAt)).limit(Math.min(filter.limit ?? 50, 200)).all();
}

export const dependenciesOf = (db: Db, id: string) =>
  db.select({ id: agentTasks.id, status: agentTasks.status, title: agentTasks.title, kind: agentTasks.kind })
    .from(agentTaskDeps).innerJoin(agentTasks, eq(agentTasks.id, agentTaskDeps.dependsOnId)).where(eq(agentTaskDeps.taskId, id)).all();

/** A task may start once every dependency has succeeded. A failed or cancelled dependency blocks it for good. */
export function readiness(db: Db, id: string): "ready" | "waiting" | "blocked" {
  const deps = dependenciesOf(db, id);
  if (deps.some((d) => d.status === "failed" || d.status === "cancelled")) return "blocked";
  return deps.every((d) => d.status === "succeeded") ? "ready" : "waiting";
}

export function hasDispatchIntent(db: Db, id: string): boolean {
  return !!db.select({ id: agentMessages.id }).from(agentMessages)
    .where(and(eq(agentMessages.taskId, id), eq(agentMessages.type, "dispatch_requested"))).get();
}

export function codeDependencies(db: Db, task: AgentTask) {
  return dependenciesOf(db, task.id).filter((dep) => dep.kind === "implement" && dep.id !== task.reviewOf && dep.id !== task.parentId);
}

const COMPLETION = "task_completed";
type Delivery = "pending" | "disabled" | "attempted" | "delivered" | "failed";
type Completion = {
  id: string;
  status: "succeeded" | "failed" | "cancelled";
  finishedAt: number;
  delivery: Delivery;
};

const completionRows = (db: Db, taskId: string) =>
  and(eq(agentMessages.taskId, taskId), eq(agentMessages.type, COMPLETION));

export function taskCompletion(db: Db, taskId: string): Completion | null {
  const row = db.select().from(agentMessages).where(completionRows(db, taskId)).get();
  return row ? JSON.parse(row.body) as Completion : null;
}

function recordCompletion(db: Db, task: AgentTask) {
  if (!isTerminal(task.status)) return;
  const event: Completion = {
    id: `task-completed:${task.id}`, status: task.status, finishedAt: task.finishedAt ?? task.updatedAt, delivery: "pending",
  };
  db.insert(agentMessages).values({
    taskId: task.id, actor: "router", type: COMPLETION, body: JSON.stringify(event), createdAt: event.finishedAt,
  }).run();
}

export function reconcileCompletions(db: Db) {
  db.transaction(() => {
    const missing = db.select().from(agentTasks).where(and(
      inArray(agentTasks.status, ["succeeded", "failed", "cancelled"]),
      sql`not exists (select 1 from ${agentMessages} where ${agentMessages.taskId} = ${agentTasks.id} and ${agentMessages.type} = ${COMPLETION})`,
    )).all();
    for (const task of missing) recordCompletion(db, task);
  }, { behavior: "immediate" });
}

export function pendingCompletions(db: Db) {
  return db.select({ taskId: agentMessages.taskId, body: agentMessages.body }).from(agentMessages)
    .where(and(eq(agentMessages.type, COMPLETION), sql`json_extract(${agentMessages.body}, '$.delivery') = 'pending'`))
    .orderBy(asc(agentMessages.id)).limit(20).all()
    .map(({ taskId, body }) => ({ taskId, event: JSON.parse(body) as Completion }));
}

export function setCompletionDelivery(db: Db, taskId: string, from: Delivery, to: Delivery): boolean {
  return db.update(agentMessages).set({ body: sql`json_set(${agentMessages.body}, '$.delivery', ${to})` })
    .where(and(completionRows(db, taskId), sql`json_extract(${agentMessages.body}, '$.delivery') = ${from}`)).run().changes > 0;
}

/** Moves a task along the state machine. Returns undefined if another process moved it first. */
export function transition(db: Db, id: string, from: TaskStatus, to: TaskStatus, patch: Partial<Pick<AgentTask, "agent" | "model" | "effort" | "billing" | "jobId" | "sessionId" | "worktreePath" | "branch" | "baseCommit" | "error">> = {}): AgentTask | undefined {
  if (!TRANSITIONS[from].includes(to)) throw new TaskError(`A ${from} task cannot become ${to}.`);
  const t = now();
  return db.transaction(() => {
    const task = db.update(agentTasks).set({
      ...patch, status: to, updatedAt: t,
      ...(to === "running" && { startedAt: t }),
      ...(isTerminal(to) && { finishedAt: t }),
    }).where(and(eq(agentTasks.id, id), eq(agentTasks.status, from))).returning().get();
    if (task) recordCompletion(db, task);
    return task;
  }, { behavior: "immediate" });
}

export function finishTask(db: Db, id: string, from: TaskStatus, to: "succeeded" | "failed" | "awaiting_approval", result: TaskResult): AgentTask | undefined {
  const checked = taskResult.parse(result);
  return db.transaction(() => {
    const task = transition(db, id, from, to);
    if (task) {
      db.update(agentTasks).set({ result: checked }).where(eq(agentTasks.id, id)).run();
      addMessage(db, id, task.agent ?? "agent", "result", checked.summary);
    }
    return task && { ...task, result: checked };
  }, { behavior: "immediate" });
}

/** Compact view for requesters: no spec body beyond the goal, no result prose beyond its summary. */
export function summarizeTask(db: Db, task: AgentTask) {
  const spec = task.spec as TaskSpec;
  const result = task.result as TaskResult | null;
  return {
    id: task.id, title: task.title, kind: task.kind, status: task.status, agent: task.agent, model: task.model, effort: task.effort ?? spec.effort ?? null,
    iteration: task.iteration, dependsOn: dependenciesOf(db, task.id).map((d) => ({ id: d.id, status: d.status })),
    goal: spec.goal.slice(0, 200), outcome: result?.outcome ?? null, summary: result?.summary ?? null, error: task.error,
  };
}

/**
 * A revision is a new task that depends on the one it revises and carries the reviewer's findings by
 * reference. The round limit comes from configuration; beyond it the owner decides.
 */
export function requestRevision(db: Db, id: string, feedback: string, requestedBy: Requester): AgentTask {
  const base = getTask(db, id);
  if (!base) throw new TaskError("Unknown task.");
  if (base.status !== "succeeded" && base.status !== "awaiting_approval") throw new TaskError("Only a finished task can be revised.");
  const limit = getAgentsConfig(db).maxIterations;
  if (base.iteration >= limit) throw new TaskError(`Revision limit reached (${limit} rounds). The owner must decide how to continue.`);
  const spec = base.spec as TaskSpec;
  const revision = createTask(db, {
    title: `${base.title} (revision ${base.iteration + 1})`, kind: base.kind, complexity: base.complexity,
    spec: { ...spec, notes: `Revision requested: ${feedback}`.slice(0, 1_500) }, dependsOn: [id],
    ...(base.agent && { agent: base.agent as never }),
  }, requestedBy);
  db.update(agentTasks).set({ parentId: id, iteration: base.iteration + 1 }).where(eq(agentTasks.id, revision.id)).run();
  addMessage(db, id, requestedBy, "revision_requested", feedback);
  return getTask(db, revision.id)!;
}

/** Asks the owner. Always allowed; it cannot grant itself. Repeating a pending request returns the same one. */
export function requestApproval(db: Db, taskId: string, action: ApprovalAction, detail: string, requestedBy: string) {
  const open = db.select().from(agentApprovals)
    .where(and(eq(agentApprovals.taskId, taskId), eq(agentApprovals.action, action), eq(agentApprovals.status, "pending"))).get();
  if (open) return open;
  if (!getTask(db, taskId)) throw new TaskError("Unknown task.");
  return db.insert(agentApprovals).values({ id: randomUUID(), taskId, action, status: "pending", requestedBy, detail: detail.slice(0, 500), createdAt: now() }).returning().get();
}

export const approvalFor = (db: Db, taskId: string, action: ApprovalAction) =>
  db.select().from(agentApprovals).where(and(eq(agentApprovals.taskId, taskId), eq(agentApprovals.action, action)))
    .orderBy(desc(agentApprovals.createdAt)).get();

/** True when a granted approval exists. `dispatch` is waived only for non-coding kinds the owner allowed. */
export const isApproved = (db: Db, taskId: string, action: ApprovalAction) => approvalFor(db, taskId, action)?.status === "granted";
export const needsOwner = (action: ApprovalAction) => ALWAYS_APPROVE.includes(action);

export function recordUsage(db: Db, taskId: string, agent: string, model: string, billing: "subscription" | "per_token" | "local", raw: Usage, aiCallId?: string, effort?: string) {
  const u = usageSchema.parse(raw);
  db.insert(agentUsage).values({ taskId, agent, model, billing, ...u, aiCallId, effort, createdAt: now() }).run();
}

/**
 * Totals by agent and billing. Measured and estimated tokens are never added together, and a list-price
 * equivalent for a subscription is reported under its own name, not as spend.
 */
export function usageReport(db: Db, sinceMs = 0, taskId?: string) {
  const rows = db.select({
    agent: agentUsage.agent, model: agentUsage.model, effort: agentUsage.effort, billing: agentUsage.billing, provenance: agentUsage.provenance, costBasis: agentUsage.costBasis,
    calls: sql<number>`count(*)`, input: sql<number>`sum(${agentUsage.inputTokens})`, output: sql<number>`sum(${agentUsage.outputTokens})`,
    cacheRead: sql<number>`sum(${agentUsage.cacheReadTokens})`, costMicros: sql<number>`sum(coalesce(${agentUsage.costMicros}, 0))`,
  }).from(agentUsage).where(taskId ? sql`${agentUsage.createdAt} >= ${sinceMs} and ${agentUsage.taskId} = ${taskId}` : sql`${agentUsage.createdAt} >= ${sinceMs}`)
    .groupBy(agentUsage.agent, agentUsage.model, agentUsage.effort, agentUsage.billing, agentUsage.provenance, agentUsage.costBasis).orderBy(asc(agentUsage.agent)).all();
  return {
    groups: rows,
    billedUsd: rows.filter((r) => r.costBasis === "billed").reduce((s, r) => s + r.costMicros, 0) / 1e6,
    listEquivalentUsd: rows.filter((r) => r.costBasis === "list_equivalent").reduce((s, r) => s + r.costMicros, 0) / 1e6,
    note: "list_equivalent is what the tokens would cost at API list prices; subscription seats are not charged it. Estimated rows are never mixed with measured ones.",
  };
}
