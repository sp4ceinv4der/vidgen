import { deliverCompletions } from "./notifications.ts";
// Runs agent tasks. Tasks live in SQLite; execution leases, retries and cancellation come from the existing
// job queue (type "agent.task"), so a stopped orchestrator loses nothing: on restart expired leases return to
// the queue and a task found `running` continues in its own worktree.
//
// What it never does: merge, publish, deploy, move work from a subscription to a paid API without the owner,
// or let an agent create tasks. Approvals are only read here (decide.ts is not imported).
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { agentApprovals, agentArtifacts, agentMessages, agentSessions, agentTasks, jobs, settings } from "../db/schema.ts";
import { NonRetryableError, Worker, type JobContext, type JobResult } from "../jobs/worker.ts";
import type { JobQueue } from "../jobs/queue.ts";
import { AdapterError, type AgentAdapter } from "./adapters/types.ts";
import { validateHandoff } from "../planning/handoff.ts";
import { HANDOFF_NOTE, readArtifact, saveArtifact } from "./artifacts.ts";
import { getAgentsConfig } from "./config.ts";
import { setAgentsConfig } from "./config-write.ts";
import type { AgentId, ArtifactRef, TaskResult, TaskSpec } from "./protocol.ts";
import { isTerminal } from "./protocol.ts";
import { route } from "./router.ts";
import {
  addMessage, codeDependencies, createTask, finishTask, getTask, isApproved, readiness, recordUsage, reconcileCompletions, requestApproval, transition, updateTask, type AgentTask, type Requester,
} from "./store.ts";
import { PROTECTED } from "./protect.ts";
import { AGENT_JOB, cancel, CRASH_ALLOWANCE, dispatch, revise } from "./requests.ts";
import { changedFiles, commitWork, createWorktree, diffAgainstBase, removeWorktree } from "./worktree.ts";

export { AGENT_JOB };
const MAX_LOOPS = 4;
const AVAILABILITY_TTL_MS = 30_000;

export interface OrchestratorOptions {
  db: Db;
  dataDir: string;
  /** Absolute path of the allowlisted repository agents work on. */
  repoRoot: string;
  adapters: Partial<Record<AgentId, AgentAdapter>>;
  queue: JobQueue;
  pollMs?: number;
  cancelPollMs?: number;
  log?: (line: string) => void;
  macosNotifications?: boolean;
}

export class Orchestrator {
  private readonly o: Required<Omit<OrchestratorOptions, "log">> & { log: (line: string) => void };
  private availability = new Map<AgentId, { at: number; ok: boolean; detail: string }>();
  private readonly startedAt = Date.now();
  private active = 0;

  constructor(options: OrchestratorOptions) {
    this.o = { pollMs: 1_000, cancelPollMs: 1_000, macosNotifications: false, log: () => {}, ...options };
  }

  private get db() { return this.o.db; }

  // ---- Requests from the owner, the CLI, the studio or MCP (all go through the same checks) ----

  /** Queues a created task. Remote (ChatGPT) coding requests wait for the owner's approval first. */
  dispatchTask(taskId: string): { queued: boolean; approvalId?: string; reason?: string } {
    // Local callers dispatch as the task's own requester; an approved remote task is queued by the sweep.
    const result = dispatch(this.db, this.o.queue, taskId, getTask(this.db, taskId)?.requestedBy ?? "ui");
    if (result.state === "already") throw new Error(`Only a created task can be dispatched (this one is ${result.status}).`);
    if (result.state === "queued") return { queued: true };
    if (result.state === "approval_required") return { queued: false, approvalId: result.approvalId };
    return { queued: false, reason: result.reason };
  }

  cancelTask(taskId: string): boolean {
    return cancel(this.db, this.o.queue, taskId);
  }

  /** Stops everything: no new work starts and running agents are killed. Tasks in flight are cancelled. */
  emergencyStop() { setAgentsConfig(this.db, { emergencyStop: true }); }
  resume() { setAgentsConfig(this.db, { emergencyStop: false }); }

  // ---- Housekeeping: runs every few seconds ----

  /** Dispatches tasks the owner has approved and repairs tasks whose job ended without the task finishing. */
  sweep(): void {
    const orphaned = this.db.select({ task: agentTasks, job: jobs }).from(agentTasks).innerJoin(jobs, eq(jobs.id, agentTasks.jobId))
      .where(and(inArray(agentTasks.status, ["queued", "running"]), inArray(jobs.status, ["failed", "cancelled", "succeeded"]))).all();
    for (const { task, job } of orphaned) {
      const to = job.status === "cancelled" ? "cancelled" : "failed";
      if (transition(this.db, task.id, task.status, to, { error: job.lastError ?? `The job ${job.status} before the task finished.` })) {
        addMessage(this.db, task.id, "router", to, job.lastError ?? `Job ${job.status}`);
      }
    }
    this.reconcileDispatch();
    this.writeHeartbeat();
  }

  private reconcileDispatch(): void {
    reconcileCompletions(this.db);
    if (getAgentsConfig(this.db).emergencyStop) return;
    const requested = this.db.select({ id: agentTasks.id }).from(agentTasks)
      .where(and(eq(agentTasks.status, "created"), sql`(
        exists (select 1 from ${agentApprovals} where ${agentApprovals.taskId} = ${agentTasks.id}
          and ${agentApprovals.action} = 'dispatch' and ${agentApprovals.status} = 'granted')
        or exists (select 1 from ${agentMessages} where ${agentMessages.taskId} = ${agentTasks.id}
          and ${agentMessages.type} = 'dispatch_requested')
      )`)).orderBy(agentTasks.createdAt, agentTasks.id).all();
    for (const { id } of requested) {
      try { this.dispatchTask(id); } catch (error) { this.o.log(`dispatch ${id.slice(0, 8)}: ${(error as Error).message}`); }
    }
  }

  private writeHeartbeat(): void {
    const adapters = Object.fromEntries([...this.availability].map(([id, a]) => [id, { ok: a.ok, detail: a.detail, checkedAt: a.at }]));
    const value = { pid: process.pid, startedAt: this.startedAt, heartbeatAt: Date.now(), active: this.active, adapters };
    this.db.insert(settings).values({ key: "agents-status", value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  }

  clearHeartbeat(): void {
    this.db.delete(settings).where(and(
      eq(settings.key, "agents-status"),
      sql`json_extract(${settings.value}, '$.pid') = ${process.pid}`,
      sql`json_extract(${settings.value}, '$.startedAt') = ${this.startedAt}`,
    )).run();
  }

  /** Checks every adapter now (the studio and MCP read the result from the heartbeat). */
  async refreshAvailability(): Promise<void> {
    this.availability.clear();
    await this.checkAvailability();
    this.writeHeartbeat();
  }

  /** Runs until aborted: `maxConcurrency` workers (read live, at most 4) plus the sweep. */
  async run(signal: AbortSignal): Promise<void> {
    const loop = async (index: number) => {
      const worker = new Worker(this.o.queue, { [AGENT_JOB]: (context) => this.handle(context) }, { leaseMs: 60_000 });
      while (!signal.aborted) {
        const config = getAgentsConfig(this.db);
        if (index >= config.maxConcurrency || config.emergencyStop) { await sleep(this.o.pollMs).catch(() => {}); continue; }
        let worked = false;
        try { worked = await worker.runOnce(); } catch (error) { this.o.log(`worker ${index}: ${(error as Error).message}`); }
        if (!worked) await sleep(this.o.pollMs).catch(() => {});
      }
    };
    const sweeper = async () => {
      while (!signal.aborted) {
        try {
          this.sweep();
          await deliverCompletions(this.db, this.o.macosNotifications && !getAgentsConfig(this.db).emergencyStop);
        } catch (error) { this.o.log(`sweep: ${(error as Error).message}`); }
        await sleep(this.o.pollMs * 2).catch(() => {});
      }
    };
    await Promise.all([sweeper(), ...Array.from({ length: MAX_LOOPS }, (_, i) => loop(i))]);
  }

  // ---- One task ----

  private async checkAvailability(): Promise<Partial<Record<AgentId, boolean>>> {
    const result: Partial<Record<AgentId, boolean>> = {};
    for (const [id, adapter] of Object.entries(this.o.adapters) as [AgentId, AgentAdapter][]) {
      let cached = this.availability.get(id);
      if (!cached || Date.now() - cached.at > AVAILABILITY_TTL_MS) {
        const a = await adapter.available();
        cached = { at: Date.now(), ok: a.ok, detail: a.detail };
        this.availability.set(id, cached);
      }
      result[id] = cached.ok;
    }
    return result;
  }

  private giveUp(task: AgentTask, ctx: JobContext, message: string): never {
    // Out of retries: the task fails with the reason instead of waiting forever. Attempts lost to a crashed
    // orchestrator (expired leases) are not the task's fault and do not count against the configured retries.
    const crashes = this.o.queue.events(ctx.job.id).filter((e) => e.type === "lease_expired").length;
    if (ctx.job.attempts - crashes >= getAgentsConfig(this.db).maxRetries + 1) {
      const current = getTask(this.db, task.id);
      if (current && !isTerminal(current.status)) transition(this.db, task.id, current.status, "failed", { error: message });
      addMessage(this.db, task.id, "router", "failed", message);
      throw new NonRetryableError(message);
    }
    const current = getTask(this.db, task.id);
    if (current?.status === "running") transition(this.db, task.id, "running", "queued");
    throw new Error(message);
  }

  async handle(ctx: JobContext): Promise<JobResult> {
    this.active++;
    try {
      return await this.handleTask(ctx);
    } finally {
      this.active--;
      try { this.reconcileDispatch(); } catch (error) { this.o.log(`reconcile dispatch: ${(error as Error).message}`); }
    }
  }

  private async handleTask(ctx: JobContext): Promise<JobResult> {
    const { taskId } = ctx.job.payload as { taskId: string };
    let task = getTask(this.db, taskId);
    if (!task) throw new NonRetryableError("Unknown task.");
    if (isTerminal(task.status)) return { status: "done" };
    const config = getAgentsConfig(this.db);
    if (config.emergencyStop) return { status: "wait", delayMs: 2_000 };

    const ready = readiness(this.db, taskId);
    if (ready === "blocked") {
      transition(this.db, taskId, task.status, "failed", { error: "A task it depends on failed or was cancelled." });
      addMessage(this.db, taskId, "router", "failed", "A dependency failed or was cancelled.");
      return { status: "done" };
    }
    if (ready === "waiting" || (codeDependencies(this.db, task).length && !(task.spec as TaskSpec).mergedBase)) return { status: "wait", delayMs: 3_000 };

    if (task.status === "running" && task.billing === "per_token") {
      // The earlier call may have been billed; it is never repeated automatically.
      transition(this.db, taskId, "running", "failed", { error: "Interrupted during a per-token call that may have been billed. Retry it deliberately." });
      return { status: "done" };
    }

    const adapters = await this.checkAvailability();
    if (getAgentsConfig(this.db).emergencyStop) return { status: "wait", delayMs: 2_000 };
    if (ctx.signal.aborted || isTerminal(getTask(this.db, taskId)!.status)) return { status: "cancelled" };
    const reviewed = task.reviewOf ? getTask(this.db, task.reviewOf) : undefined;
    const decision = route({
      config, available: adapters, paidApproved: isApproved(this.db, taskId, "paid_fallback"),
      task: { kind: task.kind, complexity: task.complexity, agent: task.agent, model: task.model, effort: task.effort ?? (task.spec as TaskSpec).effort },
      author: reviewed ? { agent: reviewed.agent, model: reviewed.model } : undefined,
    });
    if (!decision.ok) {
      if (decision.needsApproval) {
        requestApproval(this.db, taskId, "paid_fallback", decision.reason, "router");
        return { status: "wait", delayMs: 30_000 };
      }
      return this.giveUp(task, ctx, decision.reason);
    }
    const { candidate } = decision;
    const adapter = this.o.adapters[candidate.agent]!;

    if (task.kind === "video" && (candidate.billing !== "subscription" || adapter.billing !== "subscription")) {
      return this.giveUp(task, ctx, "Video tasks require a subscription adapter.");
    }
    if (task.status === "queued") {
      const moved = transition(this.db, taskId, "queued", "running", { agent: candidate.agent, model: candidate.model, effort: candidate.effort, billing: candidate.billing });
      if (!moved) return { status: "done" };
      this.o.log(`${task.kind} "${task.title}" -> ${candidate.agent}${candidate.model ? ` (${candidate.model})` : ""}`);
      addMessage(this.db, taskId, "router", "routed", `${candidate.agent}${candidate.model ? ` (${candidate.model})` : ""}, ${candidate.billing}${decision.note ? `. ${decision.note}` : ""}`);
    } else {
      updateTask(this.db, taskId, { agent: candidate.agent, model: candidate.model, effort: candidate.effort, billing: candidate.billing });
    }
    task = getTask(this.db, taskId)!;
    const spec = task.spec as TaskSpec;
    const coding = task.kind === "implement";

    // Every task works in its own worktree; read-only kinds get a detached one (tracked files only).
    let worktree = task.worktreePath ? path.join(this.o.dataDir, ...task.worktreePath.split("/")) : undefined;
    let baseCommit = task.baseCommit ?? "";
    try {
      if (!worktree || !existsSync(worktree)) {
        const baseRef = spec.mergedBase ?? spec.baseRef ?? (reviewed?.branch || undefined);
        const made = await createWorktree({ repoRoot: this.o.repoRoot, dataDir: this.o.dataDir, taskId, baseRef, detach: !coding });
        worktree = made.absolutePath;
        baseCommit = made.baseCommit;
        updateTask(this.db, taskId, { worktreePath: made.relativePath, branch: made.branch || null, baseCommit });
        addMessage(this.db, taskId, "router", "worktree", `${made.relativePath} from ${baseCommit.slice(0, 8)}`);
      }
    } catch (error) {
      return this.giveUp(task, ctx, `Could not prepare a worktree: ${(error as Error).message}`);
    }

    const attachment = task.kind === "review" && task.reviewOf ? this.diffOf(task.reviewOf, spec.limits.contextTokens * 4) : undefined;
    const session = task.sessionId ? this.db.select().from(agentSessions).where(eq(agentSessions.id, task.sessionId)).get() : undefined;

    const abort = new AbortController();
    if (ctx.signal.aborted || getTask(this.db, taskId)?.status === "cancelled" || getAgentsConfig(this.db).emergencyStop) abort.abort();
    const watcher = setInterval(() => {
      const now = getTask(this.db, taskId);
      if (now?.status === "cancelled" || getAgentsConfig(this.db).emergencyStop || ctx.signal.aborted) abort.abort();
    }, this.o.cancelPollMs);

    try {
      const outcome = await adapter.run({
        taskId, kind: task.kind, spec, cwd: worktree, model: candidate.model || undefined, options: { ...config.agents[candidate.agent]?.options, ...(candidate.effort && { reasoningEffort: candidate.effort }) },
        resumeSessionId: session && session.agent === candidate.agent ? session.externalId ?? undefined : undefined,
        attachment, timeoutMs: spec.limits.timeoutSec * 1_000, maxTurns: spec.limits.maxTurns, signal: abort.signal,
      });
      recordUsage(this.db, taskId, candidate.agent, outcome.model, outcome.billing, outcome.usage, undefined, candidate.effort);
      if (outcome.externalSessionId) {
        const id = randomUUID();
        this.db.insert(agentSessions).values({ id, agent: candidate.agent, externalId: outcome.externalSessionId, model: outcome.model, cwd: worktree, turns: outcome.turns, createdAt: Date.now(), lastUsedAt: Date.now() }).run();
        updateTask(this.db, taskId, { sessionId: id });
      }
      if (outcome.denied.length) addMessage(this.db, taskId, candidate.agent, "tools_denied", `Refused tools: ${outcome.denied.join(", ")}`);

      // Keep the task result small. Only the orchestrator may issue artifact references.
      let files: string[] = [];
      const artifacts: ArtifactRef[] = [];
      const { handoff, ...summary } = outcome.report;
      let report = summary;
      if (task.kind === "video" && report.outcome === "done" && handoff !== undefined) {
        try {
          const validated = validateHandoff(handoff);
          artifacts.push(saveArtifact(this.db, this.o.dataDir, taskId, "file", JSON.stringify(validated.handoff), HANDOFF_NOTE));
        } catch (error) {
          report = { ...report, outcome: "blocked", summary: `Cannot save production handoff: ${(error as Error).message}`.slice(0, 1500) };
        }
      }
      let commit: string | undefined;
      if (coding) {
        files = await changedFiles(worktree, baseCommit);
        const touched = files.filter((f) => PROTECTED.test(f));
        if (touched.length) {
          report = { ...report, outcome: "blocked", summary: `Stopped: protected files were changed (${touched.join(", ")}). Nothing was committed.` };
        } else if (files.length) {
          artifacts.push(saveArtifact(this.db, this.o.dataDir, taskId, "diff", await diffAgainstBase(worktree, baseCommit), `${files.length} files`));
          commit = await commitWork(worktree, `agent ${taskId.slice(0, 8)}: ${task.title}`);
        } else if (report.outcome === "done") {
          report = { ...report, outcome: "blocked", summary: `No files were changed. ${report.summary}`.slice(0, 1_500) };
        }
      }
      const result: TaskResult = { ...report, filesChanged: files, artifacts, commit, verification: undefined };
      const ok = report.outcome === "done";
      const finished = finishTask(this.db, taskId, "running", ok ? "succeeded" : "failed", result);
      if (!ok) updateTask(this.db, taskId, { error: report.summary.slice(0, 500) });
      if (ok || !coding) await removeWorktree(this.o.repoRoot, worktree).catch(() => {});
      this.o.log(`${task.kind} "${task.title}" ${ok ? "succeeded" : "failed"}${files.length ? `, ${files.length} files` : ""}`);
      if (finished && ok) this.afterSuccess(task, result);
      return { status: "done" };
    } catch (error) {
      if (!(error instanceof AdapterError)) throw error;
      if (error.usage) recordUsage(this.db, taskId, candidate.agent, candidate.model || "(tool default)", candidate.billing, error.usage, undefined, candidate.effort);
      const current = getTask(this.db, taskId);
      if (error.kind === "cancelled") {
        if (current && !isTerminal(current.status)) {
          const reason = getAgentsConfig(this.db).emergencyStop ? "Emergency stop." : "Cancelled.";
          transition(this.db, taskId, current.status, "cancelled", { error: reason });
          addMessage(this.db, taskId, "router", "cancelled", reason);
        }
        return { status: "cancelled" };
      }
      if (error.retryable) return this.giveUp(task, ctx, error.message);
      // Timeouts, crashes, usage limits and login problems may already have used quota: no automatic retry,
      // and above all no switch to a paid API.
      if (current && !isTerminal(current.status)) transition(this.db, taskId, current.status, "failed", { error: `${error.kind}: ${error.message}`.slice(0, 500) });
      addMessage(this.db, taskId, candidate.agent, "failed", `${error.kind}: ${error.message}`);
      this.o.log(`${task.kind} "${task.title}" failed: ${error.kind}`);
      return { status: "done" };
    } finally {
      clearInterval(watcher);
    }
  }

  private diffOf(taskId: string, maxChars: number) {
    const row = this.db.select().from(agentArtifacts).where(and(eq(agentArtifacts.taskId, taskId), eq(agentArtifacts.kind, "diff"))).get();
    const read = row && readArtifact(this.db, this.o.dataDir, row.id, maxChars);
    return read ? { label: "Diff under review", text: read.text } : { label: "Diff under review", text: "(no diff was recorded; inspect the worktree)" };
  }

  /** Review verdicts drive the implement -> review -> revise loop, bounded by `maxIterations`. */
  private afterSuccess(task: AgentTask, result: TaskResult): void {
    if (task.kind !== "review" || !task.reviewOf || !result.review) return;
    const reviewed = getTask(this.db, task.reviewOf);
    if (!reviewed) return;
    if (result.review.verdict === "approve") {
      requestApproval(this.db, reviewed.id, "merge", `Merge branch ${reviewed.branch}: ${reviewed.title}. Review approved: ${result.summary.slice(0, 200)}`, "router");
      addMessage(this.db, reviewed.id, "router", "ready_to_merge", "Review approved; waiting for the owner to merge.");
      return;
    }
    const config = getAgentsConfig(this.db);
    if (reviewed.iteration >= config.maxIterations) {
      addMessage(this.db, reviewed.id, "router", "iteration_limit", `Changes still requested after ${reviewed.iteration} rounds. The owner decides.`);
      return;
    }
    const feedback = result.review.findings.filter((f) => f.severity !== "minor").map((f) => `${f.file ? `${f.file}: ` : ""}${f.text}`).join("; ").slice(0, 1_200)
      || result.review.findings.map((f) => f.text).join("; ").slice(0, 1_200);
    const { task: revision } = revise(this.db, reviewed.id, feedback, "agent");
    const original = reviewed.spec as TaskSpec;
    const next = createTask(this.db, {
      title: `Review of ${revision.title}`, kind: "review", complexity: reviewed.complexity, reviewOf: revision.id, dependsOn: [revision.id],
      spec: { goal: "Review the revised change independently against the acceptance criteria.", acceptance: original.acceptance, limits: original.limits },
    }, "agent");
    this.dispatchTask(revision.id);
    this.dispatchTask(next.id);
    addMessage(this.db, reviewed.id, "router", "revision", `Round ${revision.iteration}: ${revision.id.slice(0, 8)}, review ${next.id.slice(0, 8)}`);
  }
}

/** Creates an implementation task and an independent review that waits for it. Dispatch both afterwards. */
export function createReviewedChange(db: Db, input: { title: string; spec: TaskSpec; complexity?: "low" | "medium" | "high" }, by: Requester) {
  const implement = createTask(db, { title: input.title, kind: "implement", complexity: input.complexity ?? "medium", spec: input.spec }, by);
  const review = createTask(db, {
    title: `Review: ${input.title}`, kind: "review", complexity: input.complexity ?? "medium", reviewOf: implement.id, dependsOn: [implement.id],
    spec: { goal: "Review the change independently against the acceptance criteria.", acceptance: input.spec.acceptance, limits: input.spec.limits },
  }, by);
  return { implement, review };
}
