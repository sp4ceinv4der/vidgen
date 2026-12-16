// Shared task protocol for the agent orchestrator. Everything an agent, the studio UI or an external
// orchestrator (ChatGPT over MCP) sends or receives is validated here. Messages are deliberately small:
// goals, acceptance criteria, file references and short summaries, never transcripts or raw logs.
import { z } from "zod";

/** Adapter identifiers. Models are free strings from configuration, never fixed here. */
export const AGENT_IDS = ["claude-cli", "codex-cli", "anthropic-api", "openai-api", "gemini-api", "ollama"] as const;
export type AgentId = (typeof AGENT_IDS)[number];
export const agentId = z.enum(AGENT_IDS);

/** Who pays: a subscription seat, per-token API billing, or the local machine. */
export const BILLING = ["subscription", "per_token", "local"] as const;
export type Billing = (typeof BILLING)[number];

export const TASK_KINDS = ["implement", "review", "research", "summarize", "video"] as const;
export const taskKind = z.enum(TASK_KINDS);
export type TaskKind = z.infer<typeof taskKind>;

/**
 * What an agent may do in its worktree. There is no profile with an unrestricted shell. `read_only` can read files and
 * inspect git; `edit` adds file edits; `edit_and_test` adds the project's typecheck and test commands.
 */
export const EXECUTION_PROFILES = ["read_only", "edit", "edit_and_test"] as const;
export const executionProfile = z.enum(EXECUTION_PROFILES);
export type ExecutionProfile = z.infer<typeof executionProfile>;
export const defaultProfile = (kind: TaskKind): ExecutionProfile => (kind === "implement" ? "edit_and_test" : "read_only");
/** Only implementation tasks may edit; every other kind is read-only whatever was asked. */
export const profileAllowed = (kind: TaskKind, profile: ExecutionProfile) => (kind === "implement" ? profile !== "read_only" : profile === "read_only");

export const reasoningEffort = z.enum(["minimal", "low", "medium", "high", "xhigh"]);
export type ReasoningEffort = z.infer<typeof reasoningEffort>;

export const COMPLEXITY = ["low", "medium", "high"] as const;
export const complexity = z.enum(COMPLEXITY);

export const TASK_STATUSES = ["created", "queued", "running", "awaiting_approval", "succeeded", "failed", "cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Legal moves. Terminal states have none; a revision is a new task, not a reopened one. */
export const TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  created: ["queued", "failed", "cancelled"],
  queued: ["running", "cancelled", "failed"],
  running: ["queued", "awaiting_approval", "succeeded", "failed", "cancelled"],
  awaiting_approval: ["succeeded", "failed", "cancelled", "queued"],
  succeeded: [],
  failed: [],
  cancelled: [],
};
export const isTerminal = (status: TaskStatus): status is "succeeded" | "failed" | "cancelled" => TRANSITIONS[status].length === 0;

/** A path inside the repository: relative, forward slashes, no parent segments, no drive letters. */
export const repoPath = z
  .string()
  .min(1)
  .max(260)
  .refine((p) => !p.startsWith("/") && !p.includes("\\") && !/^[a-zA-Z]:/.test(p) && !p.split("/").includes(".."), "must be a relative repository path");

export const taskSpec = z.object({
  /** What to achieve, in the requester's words. */
  goal: z.string().min(1).max(2_000),
  /** Checkable statements the result is judged against; the reviewer sees these and the diff only. */
  acceptance: z.array(z.string().min(1).max(300)).max(20).default([]),
  /** Files the agent should start from; it fetches more itself rather than receiving them inline. */
  files: z.array(repoPath).max(40).default([]),
  /** Short extra context. Anything longer belongs in an artifact and is passed by reference. */
  notes: z.string().max(1_500).default(""),
  /** Existing artifact ids the agent may read, e.g. the diff under review or a project summary. */
  artifacts: z.array(z.string().max(80)).max(20).default([]),
  /** Git ref the worktree starts from; defaults to the repository's current HEAD at dispatch. */
  baseRef: z.string().min(1).max(100).regex(/^[\w./-]+$/).optional(),
  /** Execution profile; defaults from the kind. Validated against the kind when the task is created. */
  profile: executionProfile.optional(),
  effort: reasoningEffort.optional(),
  mergedBase: z.string().regex(/^[0-9a-f]{40}$/).optional(),
  limits: z
    .object({
      /** Upper bound for the context pack handed over, in tokens (estimated, ~4 characters each). */
      contextTokens: z.number().int().min(500).max(60_000).default(8_000),
      maxTurns: z.number().int().min(1).max(100).default(20),
      timeoutSec: z.number().int().min(30).max(7_200).default(900),
    })
    .prefault({}),
});
export type TaskSpec = z.infer<typeof taskSpec>;

/** What a requester may set. Routing (agent and model) is decided by the router unless pinned. */
export const createTaskInput = z.object({
  title: z.string().min(1).max(120),
  kind: taskKind,
  complexity: complexity.default("medium"),
  spec: taskSpec,
  dependsOn: z.array(z.string()).max(20).default([]),
  /** Review tasks name the implementation they judge. */
  reviewOf: z.string().optional(),
  /** Optional pin; subject to the allowlist and to the no-paid-fallback rule. */
  agent: agentId.optional(),
  model: z.string().min(1).max(80).optional(),
  effort: reasoningEffort.optional(),
  idempotencyKey: z.string().min(1).max(100).optional(),
});
export type CreateTaskInput = z.input<typeof createTaskInput>;

export const usage = z.object({
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  cacheReadTokens: z.number().int().min(0).default(0),
  cacheWriteTokens: z.number().int().min(0).default(0),
  /**
   * measured: reported by the provider or CLI. estimated: computed by us (for example characters / 4).
   * unknown: the provider reports nothing.
   */
  provenance: z.enum(["measured", "estimated", "unknown"]),
  /**
   * billed: real money for this call. list_equivalent: what the tokens would cost at API list prices; a
   * subscription seat is NOT charged this amount. none: nothing to show.
   */
  costBasis: z.enum(["billed", "list_equivalent", "none"]),
  costMicros: z.number().int().min(0).nullable(),
});
export type Usage = z.infer<typeof usage>;

export const artifactRef = z.object({
  id: z.string().max(80),
  kind: z.enum(["diff", "log", "test_report", "file", "summary"]),
  /** Bytes, so a requester can decide whether to fetch it. */
  bytes: z.number().int().min(0),
  note: z.string().max(200).default(""),
});
export type ArtifactRef = z.infer<typeof artifactRef>;

const verificationCheck = z.object({
  command: z.enum(["typecheck", "test"]),
  status: z.enum(["passed", "failed", "blocked"]),
  note: z.string(),
  exitCode: z.number().nullable(),
  durationMs: z.number().nonnegative().optional(),
});

export const verificationResult = z.object({
  commit: z.string(),
  image: z.string().optional(),
  backend: z.enum(["native", "docker"]).optional(),
  startedAt: z.number().optional(),
  finishedAt: z.number(),
  status: z.enum(["passed", "failed", "blocked"]),
  checks: z.array(verificationCheck),
});
export type VerificationResult = z.infer<typeof verificationResult>;

export const taskResult = z.object({
  outcome: z.enum(["done", "blocked", "failed"]),
  /** The only prose a requester needs to read. */
  summary: z.string().max(1_500),
  commit: z.string().regex(/^[0-9a-f]{40}$/).optional(),
  verification: verificationResult.optional(),
  filesChanged: z.array(repoPath).max(200).default([]),
  tests: z.object({ ran: z.boolean(), passed: z.number().int().min(0), failed: z.number().int().min(0), note: z.string().max(300).default("") }).optional(),
  /** Review tasks: structured findings instead of free text. */
  review: z
    .object({
      verdict: z.enum(["approve", "changes_requested"]),
      findings: z.array(z.object({ file: repoPath.optional(), severity: z.enum(["blocker", "major", "minor"]), text: z.string().max(400) })).max(30),
    })
    .optional(),
  artifacts: z.array(artifactRef).max(20).default([]),
  followUps: z.array(z.string().max(200)).max(10).default([]),
});
export type TaskResult = z.infer<typeof taskResult>;

/** Actions that need the owner. Granting is possible only from the studio UI (see decide.ts). */
export const APPROVAL_ACTIONS = ["dispatch", "merge", "publish", "deploy", "paid_fallback", "budget"] as const;
export const approvalAction = z.enum(APPROVAL_ACTIONS);
export type ApprovalAction = z.infer<typeof approvalAction>;

/** Actions with no way around the owner, whatever the configuration says. */
export const ALWAYS_APPROVE: readonly ApprovalAction[] = ["merge", "publish", "deploy", "paid_fallback", "budget"];

// ---- Configuration (stored in `settings` under "agents"; edited in the studio, never over MCP) ----

const adapterSettings = z.object({
  enabled: z.boolean(),
  /** Model name passed to the adapter. Empty means the tool's own default. */
  model: z.string().max(80).default(""),
  billing: z.enum(BILLING),
  /** Extra adapter-specific arguments, validated by the adapter. */
  options: z.record(z.string(), z.string()).default({}),
});

const routingRule = z.object({
  kind: taskKind,
  complexity: complexity.optional(),
  /** Tried in order; the first enabled, available adapter that satisfies the budget and billing rules wins. */
  prefer: z.array(z.object({ agent: agentId, model: z.string().max(80).optional(), effort: reasoningEffort.optional() })).min(1).max(6),
});

export const agentsConfig = z.object({
  /**
   * A review prefers a different agent, then a different model. When only the implementing agent is available,
   * it may review in a fresh session that sees only the diff (true), or the review waits (false).
   */
  sameAgentReview: z.boolean().default(true),
  /** Brakes on what an external orchestrator can queue, so a runaway assistant cannot flood the machine. */
  remoteLimits: z.object({ maxOpen: z.number().int().min(1).max(50), perHour: z.number().int().min(1).max(500) }).default({ maxOpen: 10, perHour: 30 }),
  /** Task kinds that need the owner's approval before they start when an external orchestrator (ChatGPT) requested them. */
  dispatchApprovalKinds: z.array(taskKind).default(["implement", "video"]),
  /** Hard ceiling of 4 so a typo cannot start a swarm; the initial value is 2. */
  maxConcurrency: z.number().int().min(1).max(4),
  maxRetries: z.number().int().min(0).max(3),
  /** Implement -> review -> revise rounds before the task is handed to the owner. */
  maxIterations: z.number().int().min(1).max(5),
  /** Only the owner can change this, and it never turns on silently: see paid fallback rules. */
  allowPaidFallback: z.literal(false),
  /** Approved repository roots, relative to the application root. "." is this repository. */
  repos: z.array(z.string().min(1).max(100)).min(1),
  agents: z.partialRecord(agentId, adapterSettings),
  routing: z.array(routingRule),
  maxCodexEffort: reasoningEffort.optional(),
  /** Start-of-day cap on per-token spend by agents, in USD. Zero blocks every paid adapter. */
  dailyPaidLimitUsd: z.number().min(0).max(1_000),
  emergencyStop: z.boolean(),
});
export type AgentsConfig = z.infer<typeof agentsConfig>;
