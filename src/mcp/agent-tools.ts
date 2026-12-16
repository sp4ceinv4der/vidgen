// Tools for orchestrating agent tasks from an external assistant (ChatGPT). Five of them act; eight only read.
//
// What these tools can NOT do, by construction: grant any approval, merge, publish, deploy, run a shell command,
// choose a paid fallback, change configuration or turn the emergency stop off. They only create and queue
// records that the orchestrator process (`npm run agents`) executes, and they ask the owner through the
// approval table. The owner decides in the studio. tests/agents-mcp.test.ts follows this module's imports to
// prove it cannot reach the code that grants approvals or writes configuration.
import { and, count, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import { ZodError, z } from "zod";
import { agentArtifacts, agentMessages, agentTasks, agentUsage } from "../db/schema.ts";
import { JobQueue } from "../jobs/queue.ts";
import { readArtifact } from "../agents/artifacts.ts";
import { getAgentsConfig } from "../agents/config.ts";
import { PROTECTED } from "../agents/protect.ts";
import {
  AGENT_IDS, agentId, complexity, EXECUTION_PROFILES, executionProfile, reasoningEffort, repoPath, TASK_KINDS, TASK_STATUSES, taskKind, type TaskResult, type TaskSpec, type TaskStatus,
} from "../agents/protocol.ts";
import { cancel, dispatch, revise } from "../agents/requests.ts";
import { blockedReason, openApprovals, orchestratorState, START_AGENTS } from "../agents/status.ts";
import {
  approvalFor, createTask, dependenciesOf, getTask, requestApproval, summarizeTask, taskCompletion, TaskError, usageReport, type AgentTask,
} from "../agents/store.ts";
import { redact } from "./settings.ts";
import { ACTION, DESTRUCTIVE_ACTION, READ_ONLY, ToolInputError, type Tool, type ToolContext } from "./types.ts";

const taskArg = z.string().regex(/^[0-9a-f-]{36}$/, "A task id looks like 3f2a1c9e-....").describe("Task id from create_task or list_tasks.");
const OPEN: TaskStatus[] = ["created", "queued", "running", "awaiting_approval"];
const DUPLICATE_WINDOW_MS = 15 * 60_000;
const short = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

/** Turns the domain errors written for people into messages an assistant may see; anything else stays hidden. */
function guard<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof TaskError || error instanceof ToolInputError) throw new ToolInputError(error.message);
    if (error instanceof ZodError) throw new ToolInputError(`Invalid input: ${error.issues.map((i) => `${i.path.join(".") || "value"} ${i.message}`).join("; ").slice(0, 300)}`);
    throw error;
  }
}

function need(ctx: ToolContext, id: string): AgentTask {
  const task = getTask(ctx.db, id);
  if (!task) throw new ToolInputError("Unknown task. Use list_tasks to see task ids.");
  return task;
}

const compact = (ctx: ToolContext, task: AgentTask, state = orchestratorState(ctx.db)) => ({
  id: task.id, title: short(task.title, 80), kind: task.kind, status: task.status, agent: task.agent, model: task.model || null, effort: task.effort ?? (task.spec as TaskSpec).effort ?? null,
  iteration: task.iteration, blocked: blockedReason(ctx.db, task, state),
});

const encodeCursor = (t: AgentTask) => Buffer.from(`${t.createdAt}:${t.id}`).toString("base64url");
function decodeCursor(cursor: string): { at: number; id: string } {
  const [at, id] = Buffer.from(cursor, "base64url").toString().split(":");
  if (!at || !id || !Number.isFinite(Number(at))) throw new ToolInputError("Invalid cursor. Use the nextCursor from the previous answer.");
  return { at: Number(at), id };
}

/** Splits a unified diff into its per-file sections. */
function sections(diff: string) {
  const parts = diff.split(/^(?=diff --git )/m).filter((p) => p.startsWith("diff --git "));
  return parts.map((text) => {
    const path = /^diff --git a\/(.+?) b\//.exec(text)?.[1] ?? "?";
    let additions = 0;
    let deletions = 0;
    for (const line of text.split("\n")) {
      if (line.startsWith("+") && !line.startsWith("+++")) additions++;
      else if (line.startsWith("-") && !line.startsWith("---")) deletions++;
    }
    return { path, additions, deletions, text };
  });
}

const latestArtifact = (ctx: ToolContext, taskId: string, kind: "diff") =>
  ctx.db.select().from(agentArtifacts).where(and(eq(agentArtifacts.taskId, taskId), eq(agentArtifacts.kind, kind))).orderBy(desc(agentArtifacts.createdAt)).get();

export const AGENT_TOOLS: Tool[] = [
  {
    name: "list_agents", group: "agents", title: "List agents", annotations: READ_ONLY,
    description: "The configured worker agents (Claude Code, Codex, API and local models): enabled or not, model, billing (subscription, per_token, local), last known availability and how many tasks each is running, plus the routing rules and execution profiles. Models and routing are set by the owner; this only reports them.",
    input: {},
    run(ctx) {
      const config = getAgentsConfig(ctx.db);
      const state = orchestratorState(ctx.db);
      const running = new Map(ctx.db.select({ agent: agentTasks.agent, n: count() }).from(agentTasks).where(eq(agentTasks.status, "running")).groupBy(agentTasks.agent).all().map((r) => [r.agent, r.n]));
      return {
        orchestratorRunning: state.running,
        agents: AGENT_IDS.map((id) => {
          const a = config.agents[id];
          const seen = state.adapters[id];
          return { id, enabled: a?.enabled ?? false, model: a?.model || "(tool default)", billing: a?.billing ?? null, available: seen ? seen.available : null, availability: seen?.detail ?? "not reported (the orchestrator has no adapter for it)", running: running.get(id) ?? 0 };
        }),
        maxCodexEffort: config.maxCodexEffort ?? "low",
        routing: config.routing.map((r) => ({ kind: r.kind, complexity: r.complexity ?? "any", prefer: r.prefer })),
        profiles: { read_only: "read files and inspect git; for research, review, summarize", edit: "also edit files (implement only)", edit_and_test: "also run typecheck and the test suite (implement only; default for implement)" },
        note: "Per-token agents are never used without the owner's approval for the task. There is no automatic fallback from a subscription agent to a paid one.",
      };
    },
  },
  {
    name: "get_agent_status", group: "agents", title: "Orchestrator status",
    annotations: READ_ONLY,
    description: "Is the orchestrator running (heartbeat age), how many workers are configured and busy, whether the emergency stop is on, task counts by status, which tasks are blocked and why, and your remaining allowance for creating tasks. Call this first when a task is not moving.",
    input: { agent: agentId.optional().describe("Add detail for one agent.") },
    run(ctx, { agent }: { agent?: z.infer<typeof agentId> }) {
      const config = getAgentsConfig(ctx.db);
      const state = orchestratorState(ctx.db);
      const counts = Object.fromEntries(TASK_STATUSES.map((s) => [s, 0]));
      for (const r of ctx.db.select({ status: agentTasks.status, n: count() }).from(agentTasks).groupBy(agentTasks.status).all()) counts[r.status] = r.n;
      const open = ctx.db.select().from(agentTasks).where(inArray(agentTasks.status, OPEN)).orderBy(desc(agentTasks.createdAt)).limit(40).all();
      const blocked = open.map((t) => ({ id: t.id, title: short(t.title, 60), status: t.status, reason: blockedReason(ctx.db, t, state) })).filter((b) => b.reason).slice(0, 10);
      const remoteOpen = ctx.db.select({ n: count() }).from(agentTasks).where(and(eq(agentTasks.requestedBy, "chatgpt"), inArray(agentTasks.status, ["created", "queued", "running"]))).get()?.n ?? 0;
      const lastHour = ctx.db.select({ n: count() }).from(agentTasks).where(and(eq(agentTasks.requestedBy, "chatgpt"), gte(agentTasks.createdAt, Date.now() - 3_600_000))).get()?.n ?? 0;
      const a = agent ? config.agents[agent] : undefined;
      return {
        orchestrator: state, tasks: counts, blocked,
        remoteAllowance: { open: remoteOpen, maxOpen: config.remoteLimits.maxOpen, createdLastHour: lastHour, maxPerHour: config.remoteLimits.perHour },
        ...(agent && { agent: { id: agent, enabled: a?.enabled ?? false, model: a?.model || "(tool default)", billing: a?.billing ?? null, available: state.adapters[agent]?.available ?? null, detail: state.adapters[agent]?.detail ?? "not reported" } }),
        ...(!state.running && { hint: `The orchestrator is not running. The owner starts it with: ${START_AGENTS}` }),
      };
    },
  },
  {
    name: "create_task", group: "agents", title: "Create task", annotations: ACTION,
    description: "Create (not start) a task for an agent: implement (edits code in an isolated git worktree), review (independent, sees only the diff), research, summarize or video (read-only). For production planning, request a video handoff with a subscription CLI. Only the local owner can import it. Give a goal and checkable acceptance criteria; name files the agent should start from instead of pasting code. You may pin a provider (agent) and model and choose an execution profile; otherwise the owner's routing rules apply. Repeating an identical request returns the existing task. Then call dispatch_task. Coding and video tasks need the owner's approval before they run.",
    input: {
      title: z.string().min(1).max(120), kind: taskKind, goal: z.string().min(1).max(2000),
      acceptance: z.array(z.string().min(1).max(300)).max(20).default([]).describe("Checkable statements the result is judged against."),
      files: z.array(repoPath).max(40).default([]).describe("Repository-relative starting points."),
      notes: z.string().max(1500).default(""), complexity: complexity.default("medium"),
      dependsOn: z.array(taskArg).max(20).default([]), reviewOf: taskArg.optional().describe("For kind=review: the implementation task being judged."),
      agent: agentId.optional().describe("Provider to use; must be enabled. Leave out to let routing choose."), model: z.string().min(1).max(80).optional(), effort: reasoningEffort.optional(),
      profile: executionProfile.optional().describe("read_only | edit | edit_and_test. Implement defaults to edit_and_test; all other kinds are read_only."),
      maxTurns: z.number().int().min(1).max(100).optional(), timeoutSec: z.number().int().min(30).max(7200).optional(),
      idempotencyKey: z.string().min(1).max(80).optional().describe("Your own key; the same key always returns the same task."),
    },
    run(ctx, a) {
      return guard(() => {
        const config = getAgentsConfig(ctx.db);
        const blockedFile = (a.files as string[]).find((f) => PROTECTED.test(f));
        if (blockedFile) throw new ToolInputError(`${blockedFile} is protected and cannot be a starting point.`);

        // The same request twice (a retry, a repeated message) returns the first task instead of making a second.
        const recent = ctx.db.select().from(agentTasks).where(and(eq(agentTasks.requestedBy, "chatgpt"), gte(agentTasks.createdAt, Date.now() - DUPLICATE_WINDOW_MS), inArray(agentTasks.status, [...OPEN, "succeeded"]))).all();
        const same = recent.find((t) => {
          const s = t.spec as TaskSpec;
          return t.title === a.title && t.kind === a.kind && s.goal === a.goal && JSON.stringify(s.files) === JSON.stringify(a.files) && JSON.stringify(s.acceptance) === JSON.stringify(a.acceptance)
            && t.complexity === a.complexity && (s.effort ?? null) === (a.effort ?? null)
            && (t.status === "created" ? t.agent === (a.agent ?? null) && t.model === (a.model ?? null) : !a.agent && !a.model)
            && t.reviewOf === (a.reviewOf ?? null) && JSON.stringify(dependenciesOf(ctx.db, t.id).map((d) => d.id).sort()) === JSON.stringify([...a.dependsOn].sort());
        });
        if (same || (a.idempotencyKey && ctx.db.select().from(agentTasks).where(eq(agentTasks.idempotencyKey, `chatgpt:${a.idempotencyKey}`)).get())) {
          const task = same ?? ctx.db.select().from(agentTasks).where(eq(agentTasks.idempotencyKey, `chatgpt:${a.idempotencyKey}`)).get()!;
          return { task: compact(ctx, task), duplicate: true, next: "An identical task already exists; use it." };
        }

        const open = ctx.db.select({ n: count() }).from(agentTasks).where(and(eq(agentTasks.requestedBy, "chatgpt"), inArray(agentTasks.status, ["created", "queued", "running"]))).get()!.n;
        if (open >= config.remoteLimits.maxOpen) throw new ToolInputError(`Too many open tasks from the assistant (${open}/${config.remoteLimits.maxOpen}). Wait for some to finish or cancel one.`);
        const hour = ctx.db.select({ n: count() }).from(agentTasks).where(and(eq(agentTasks.requestedBy, "chatgpt"), gte(agentTasks.createdAt, Date.now() - 3_600_000))).get()!.n;
        if (hour >= config.remoteLimits.perHour) throw new ToolInputError(`Hourly limit of ${config.remoteLimits.perHour} assistant-created tasks reached.`);

        const task = createTask(ctx.db, {
          title: a.title, kind: a.kind, complexity: a.complexity, dependsOn: a.dependsOn, reviewOf: a.reviewOf, agent: a.agent, model: a.model, effort: a.effort,
          idempotencyKey: a.idempotencyKey ? `chatgpt:${a.idempotencyKey}` : undefined,
          spec: { goal: a.goal, acceptance: a.acceptance, files: a.files, notes: a.notes, profile: a.profile,
            limits: { ...(a.maxTurns && { maxTurns: a.maxTurns }), ...(a.timeoutSec && { timeoutSec: a.timeoutSec }) } },
        }, "chatgpt");
        return {
          task: compact(ctx, task), duplicate: false,
          next: config.dispatchApprovalKinds.includes(task.kind) ? "Call dispatch_task. This kind needs the owner's approval in the studio before it runs." : "Call dispatch_task to start it.",
          ...(config.emergencyStop && { warning: "Emergency stop is on; nothing will start until the owner resumes." }),
        };
      });
    },
  },
  {
    name: "list_tasks", group: "agents", title: "List tasks", annotations: READ_ONLY,
    description: "Tasks newest first, one short line each with status and, when it is not moving, why. Filter by status or kind. Use nextCursor to page.",
    input: {
      status: z.array(z.enum(TASK_STATUSES)).max(7).optional(), kind: z.enum(TASK_KINDS).optional(),
      limit: z.number().int().min(1).max(50).default(20), cursor: z.string().max(200).optional(),
    },
    run(ctx, { status, kind, limit = 20, cursor }: { status?: TaskStatus[]; kind?: (typeof TASK_KINDS)[number]; limit?: number; cursor?: string }) {
      return guard(() => {
        const after = cursor ? decodeCursor(cursor) : undefined;
        const rows = ctx.db.select().from(agentTasks).where(and(
          status?.length ? inArray(agentTasks.status, status) : undefined, kind ? eq(agentTasks.kind, kind) : undefined,
          after ? or(lt(agentTasks.createdAt, after.at), and(eq(agentTasks.createdAt, after.at), lt(agentTasks.id, after.id))) : undefined,
        )).orderBy(desc(agentTasks.createdAt), desc(agentTasks.id)).limit(limit + 1).all();
        const page = rows.slice(0, limit);
        const state = orchestratorState(ctx.db);
        return { tasks: page.map((t) => compact(ctx, t, state)), nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]!) : null };
      });
    },
  },
  {
    name: "dispatch_task", group: "agents", title: "Dispatch task", annotations: ACTION,
    description: "Queue a created task so the orchestrator runs it. Safe to repeat: a task already queued, running or finished is reported, not started again. A coding task you requested is held until the owner approves it in the studio; the answer says so and gives the approval id. Refused while the emergency stop is on.",
    input: { task: taskArg },
    run(ctx, { task: id }: { task: string }) {
      return guard(() => {
        need(ctx, id);
        const result = dispatch(ctx.db, new JobQueue(ctx.db), id, "chatgpt");
        const task = getTask(ctx.db, id)!;
        const message = result.state === "queued" ? "Queued. Poll get_task_status." : result.state === "approval_required"
          ? "Held for the owner's approval in the studio (AI Workspace). It will start automatically once approved. You cannot grant it."
          : result.state === "already" ? `Task is already ${result.status}.` : result.reason;
        return { task: compact(ctx, task), result: result.state === "already" ? "already_dispatched" : result.state, ...(result.state === "approval_required" && { approvalId: result.approvalId }), message };
      });
    },
  },
  {
    name: "get_task_status", group: "agents", title: "Task status", annotations: READ_ONLY,
    description: "One task's state: status, agent and model, execution profile, recorded commit and owner verification, what it is waiting for (blocked), prerequisites, pending owner approvals, measured token use and the latest few log lines. Small; poll this rather than asking for results.",
    input: { task: taskArg, messages: z.number().int().min(0).max(30).default(5) },
    run(ctx, { task: id, messages = 5 }: { task: string; messages?: number }) {
      return guard(() => {
        const task = need(ctx, id);
        const spec = task.spec as TaskSpec;
        const result = task.result as TaskResult | null;
        const usage = usageReport(ctx.db, 0, id).groups;
        const log = ctx.db.select().from(agentMessages).where(eq(agentMessages.taskId, id)).orderBy(desc(agentMessages.id)).limit(messages).all().reverse();
        return {
          ...compact(ctx, task), goal: short(spec.goal, 300), profile: spec.profile ?? (task.kind === "implement" ? "edit_and_test" : "read_only"),
          completion: taskCompletion(ctx.db, id), mergedBase: (task.spec as TaskSpec).mergedBase ?? null, outcome: result?.outcome ?? null, commit: result?.commit ?? null, verification: result?.verification ?? null,
          billing: task.billing, branch: task.branch, requestedBy: task.requestedBy, reviewOf: task.reviewOf, parent: task.parentId,
          createdAt: new Date(task.createdAt).toISOString(), startedAt: task.startedAt ? new Date(task.startedAt).toISOString() : null, finishedAt: task.finishedAt ? new Date(task.finishedAt).toISOString() : null,
          error: task.error ? redact(short(task.error, 300)) : null,
          dependsOn: dependenciesOf(ctx.db, id).map((d) => ({ id: d.id, status: d.status })),
          approvals: openApprovals(ctx.db, [id]).map((a) => ({ id: a.id, action: a.action, detail: short(a.detail, 120) })),
          usage: usage.map((u) => ({ agent: u.agent, model: u.model, effort: u.effort, billing: u.billing, provenance: u.provenance, costBasis: u.costBasis, inputTokens: u.input, outputTokens: u.output, cacheReadTokens: u.cacheRead })),
          log: log.map((m) => `${m.actor}: ${m.type} ${short(redact(m.body), 140)}`),
          next: task.status === "succeeded" || task.status === "failed" ? "get_task_result" : null,
        };
      });
    },
  },
  {
    name: "get_task_result", group: "agents", title: "Task result", annotations: READ_ONLY,
    description: "The structured result of a finished task: outcome, summary, agent-reported tests, exact commit and owner verification, review verdict and findings, changed files (measured from git) and artifact references. Findings and files page with offsets. Use get_git_diff or get_task_artifact for the diff or logs.",
    input: { task: taskArg, offset: z.number().int().min(0).default(0).describe("Where to start in findings and files."), limit: z.number().int().min(1).max(50).default(20) },
    run(ctx, { task: id, offset = 0, limit = 20 }: { task: string; offset?: number; limit?: number }) {
      return guard(() => {
        const task = need(ctx, id);
        const result = task.result as TaskResult | null;
        if (!result) return { id, status: task.status, available: false, completion: taskCompletion(ctx.db, id), blocked: blockedReason(ctx.db, task), reason: "No result yet. Poll get_task_status." };
        const findings = result.review?.findings ?? [];
        const page = <T,>(list: T[]) => ({ items: list.slice(offset, offset + limit), total: list.length, nextOffset: offset + limit < list.length ? offset + limit : null });
        const f = page(findings);
        const files = page(result.filesChanged);
        return {
          id, status: task.status, available: true, completion: taskCompletion(ctx.db, id), mergedBase: (task.spec as TaskSpec).mergedBase ?? null, outcome: result.outcome, summary: redact(result.summary), tests: result.tests ?? null,
          commit: result.commit ?? null, verification: result.verification ?? null,
          review: result.review ? { verdict: result.review.verdict, findings: f.items.map((x) => ({ ...x, text: redact(x.text) })), findingsTotal: f.total, findingsNextOffset: f.nextOffset } : null,
          filesChanged: files.items, filesTotal: files.total, filesNextOffset: files.nextOffset,
          artifacts: result.artifacts, followUps: result.followUps.map(redact), branch: task.branch,
          note: task.kind === "video"
            ? "Only the local owner may import a production handoff. After import, get_task_status logs the new project ID as handoff_imported."
            : "A branch is never merged by an assistant. The owner reviews and merges in the studio.",
        };
      });
    },
  },
  {
    name: "request_revision", group: "agents", title: "Request revision", annotations: ACTION,
    description: "Ask for another round on a finished task, with short feedback. Creates a new task that starts from the previous branch (it does not run yet); call dispatch_task for it. Repeating the call returns the round that already exists. Stops at the owner's iteration limit.",
    input: { task: taskArg, feedback: z.string().min(1).max(1000) },
    run(ctx, { task: id, feedback }: { task: string; feedback: string }) {
      return guard(() => {
        need(ctx, id);
        const { task, duplicate } = revise(ctx.db, id, feedback, "chatgpt");
        return { task: compact(ctx, task), duplicate, next: duplicate ? "That revision already exists." : "Call dispatch_task for the new task." };
      });
    },
  },
  {
    name: "cancel_task", group: "agents", title: "Cancel task", annotations: DESTRUCTIVE_ACTION,
    description: "Cancel a task that has not finished. A running agent is stopped and its unfinished work in the worktree is discarded from further use. Finished tasks cannot be cancelled. Safe to repeat.",
    input: { task: taskArg },
    run(ctx, { task: id }: { task: string }) {
      return guard(() => {
        need(ctx, id);
        const cancelled = cancel(ctx.db, new JobQueue(ctx.db), id, "chatgpt");
        return { cancelled, task: compact(ctx, getTask(ctx.db, id)!), ...(cancelled ? {} : { message: "Nothing to cancel: the task had already finished." }) };
      });
    },
  },
  {
    name: "get_usage_report", group: "agents", title: "Agent usage report", annotations: READ_ONLY,
    description: "Token use by agent over the last N days, or for one task. Every row says whether it was measured (reported by the tool), estimated or unknown, and whether the cost is billed or only a list-price equivalent. A subscription seat is not charged list-equivalent money. Per-token spend is shown against the owner's daily limit.",
    input: { days: z.number().int().min(1).max(90).default(7), task: taskArg.optional() },
    run(ctx, { days = 7, task }: { days?: number; task?: string }) {
      return guard(() => {
        if (task) need(ctx, task);
        const config = getAgentsConfig(ctx.db);
        const report = usageReport(ctx.db, Date.now() - days * 86_400_000, task);
        const startOfDay = new Date().setHours(0, 0, 0, 0);
        const today = ctx.db.select({ micros: sql<number>`coalesce(sum(${agentUsage.costMicros}), 0)` }).from(agentUsage).where(and(eq(agentUsage.costBasis, "billed"), gte(agentUsage.createdAt, startOfDay))).get()?.micros ?? 0;
        return {
          window: task ? `task ${task}` : `last ${days} days`,
          groups: report.groups.map((g) => ({ agent: g.agent, model: g.model, effort: g.effort, billing: g.billing, provenance: g.provenance, costBasis: g.costBasis, calls: g.calls, inputTokens: g.input, outputTokens: g.output, cacheReadTokens: g.cacheRead, costUsd: g.costMicros ? Math.round(g.costMicros / 100) / 10_000 : null })),
          billedUsd: report.billedUsd, listEquivalentUsd: report.listEquivalentUsd,
          paidToday: { billedUsd: Math.round(today / 100) / 10_000, dailyLimitUsd: config.dailyPaidLimitUsd },
          note: report.note, quota: "Remaining subscription quota is not reported by Claude Code or Codex, so none is shown.",
        };
      });
    },
  },
  {
    name: "get_git_diff", group: "agents", title: "Task git diff", annotations: READ_ONLY,
    description: "The diff a coding task produced (recorded when it finished), as a per-file summary with additions and deletions and the unified diff text, paged by characters. Pass file to see one file. Read-only; nothing here runs git on arbitrary refs.",
    input: { task: taskArg, file: repoPath.optional(), offset: z.number().int().min(0).default(0), maxChars: z.number().int().min(500).max(20_000).default(8_000) },
    run(ctx, { task: id, file, offset = 0, maxChars = 8_000 }: { task: string; file?: string; offset?: number; maxChars?: number }) {
      return guard(() => {
        need(ctx, id);
        const row = latestArtifact(ctx, id, "diff");
        const full = row && readArtifact(ctx.db, ctx.dataDir, row.id, 5_000_000);
        if (!full) return { id, available: false, reason: "No diff was recorded for this task (it changed nothing, or has not finished)." };
        const parts = sections(full.text);
        const chosen = file ? parts.filter((p) => p.path === file) : parts;
        if (file && !chosen.length) throw new ToolInputError(`No changes to ${file} in this task. Files: ${parts.map((p) => p.path).slice(0, 20).join(", ")}`);
        const text = redact(chosen.map((p) => p.text).join(""));
        const slice = text.slice(offset, offset + maxChars);
        return {
          id, available: true, artifact: row.id, files: parts.slice(0, 60).map(({ path, additions, deletions }) => ({ path, additions, deletions })), fileCount: parts.length,
          text: slice, offset, totalChars: text.length, nextOffset: offset + maxChars < text.length ? offset + maxChars : null,
        };
      });
    },
  },
  {
    name: "get_task_artifact", group: "agents", title: "Task artifact", annotations: READ_ONLY,
    description: "Read an artifact (diff, test report, log, summary, video handoff) by the id listed in a task result, in slices. Keys and tokens are redacted.",
    input: { artifact: z.string().regex(/^[0-9a-f-]{36}$/), offset: z.number().int().min(0).default(0), maxChars: z.number().int().min(500).max(20_000).default(8_000) },
    run(ctx, { artifact, offset = 0, maxChars = 8_000 }: { artifact: string; offset?: number; maxChars?: number }) {
      return guard(() => {
        const row = ctx.db.select().from(agentArtifacts).where(eq(agentArtifacts.id, artifact)).get();
        if (!row) throw new ToolInputError("Unknown artifact. Ids are listed in get_task_result.");
        const all = redact(readArtifact(ctx.db, ctx.dataDir, artifact, 5_000_000)?.text ?? "");
        return { id: artifact, task: row.taskId, kind: row.kind, bytes: row.bytes, note: row.note, text: all.slice(offset, offset + maxChars), offset, nextOffset: offset + maxChars < all.length ? offset + maxChars : null };
      });
    },
  },
  {
    name: "request_approval", group: "agents", title: "Ask the owner to approve running a task", annotations: ACTION,
    description: "Ask the owner to approve running one of your created tasks, with a short reason shown to them. This only records a request; only the owner can grant it, in the studio, and you cannot. Only action 'dispatch' exists: merging, publishing, deploying, paid agents and budget changes cannot be requested or granted through this connection. Repeating returns the pending request; a denied request is not re-asked.",
    input: { task: taskArg, action: z.literal("dispatch"), reason: z.string().min(1).max(300) },
    run(ctx, { task: id, reason }: { task: string; reason: string }) {
      return guard(() => {
        const task = need(ctx, id);
        if (task.status !== "created") throw new ToolInputError(`Only a created task can be approved for running (this one is ${task.status}).`);
        const earlier = approvalFor(ctx.db, id, "dispatch");
        if (earlier && earlier.status !== "pending") {
          return { approvalId: earlier.id, status: earlier.status, message: earlier.status === "granted" ? "Already approved. Call dispatch_task." : "The owner denied this earlier; it is not asked again." };
        }
        const approval = requestApproval(ctx.db, id, "dispatch", `The assistant asks: ${short(reason, 240)}`, "chatgpt");
        return { approvalId: approval.id, status: approval.status, message: "Recorded. Only the owner can approve it, in the studio (AI Workspace). Poll get_task_status." };
      });
    },
  },
];
