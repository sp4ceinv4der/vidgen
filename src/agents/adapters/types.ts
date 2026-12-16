// The contract every worker adapter (CLI or API) fulfils. An adapter runs ONE turn-sequence for one task
// inside a directory it is given, and reports back in protocol types. It never decides routing, retries,
// fallback to another provider or approvals; the orchestrator does.
import type { Handoff } from "../../planning/handoff.ts";
import type { AgentId, Billing, TaskKind, TaskResult, TaskSpec, Usage } from "../protocol.ts";

export interface RunRequest {
  taskId: string;
  kind: TaskKind;
  spec: TaskSpec;
  /** Absolute task worktree directory. Read-only tasks use a detached checkout. */
  cwd: string;
  /** Model name from configuration; empty or undefined means the tool's own default. */
  model?: string;
  /** The tool's own session id from an earlier run of this task, to continue it. */
  resumeSessionId?: string;
  /** Diff or other reference text to put in the prompt (reviews). Trimmed to the context budget. */
  attachment?: { label: string; text: string };
  /** Adapter-specific settings from configuration (for example Codex `reasoningEffort`). Validated by the adapter. */
  options?: Record<string, string>;
  timeoutMs: number;
  maxTurns: number;
  signal?: AbortSignal;
}

/** Agent-reported part of a result. Only the orchestrator records files, artifacts and commit metadata. */
export type AgentReport = Omit<TaskResult, "filesChanged" | "artifacts" | "commit" | "verification"> & { handoff?: Handoff };

export interface RunOutcome {
  report: AgentReport;
  usage: Usage;
  billing: Billing;
  model: string;
  /** Present when the tool can resume this conversation later. */
  externalSessionId?: string;
  turns: number;
  /** Tools the agent tried and was refused; a signal that the task needs a wider tool set or approval. */
  denied: string[];
}

export type AdapterErrorKind = "auth" | "limit" | "timeout" | "cancelled" | "crash" | "bad_output" | "unavailable";

export class AdapterError extends Error {
  readonly kind: AdapterErrorKind;
  /** Usage consumed before the failure, when the tool reported it, so failed attempts are still counted. */
  readonly usage?: Usage;
  constructor(kind: AdapterErrorKind, message: string, usage?: Usage) {
    super(message);
    this.kind = kind;
    this.usage = usage;
  }
  /**
   * Only failures where nothing was consumed are worth a blind retry. A timeout or crash may already have used
   * quota or money, and a usage limit or login problem will not fix itself, so none of those retry.
   */
  get retryable() {
    return this.kind === "unavailable";
  }
}

export interface Availability {
  ok: boolean;
  /** Why not, or the detected version when ok. Never contains credentials. */
  detail: string;
  /** "subscription" when the tool is signed in with an account, "per_token" when it would use an API key. */
  authentication?: "subscription" | "per_token" | "local" | "none";
}

export interface AgentAdapter {
  readonly id: AgentId;
  readonly billing: Billing;
  available(): Promise<Availability>;
  run(request: RunRequest): Promise<RunOutcome>;
}
