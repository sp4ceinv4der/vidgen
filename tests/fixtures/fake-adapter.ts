// A scriptable adapter for orchestrator tests. Tests only: the application has no stand-in agents.
import { writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { AdapterError, type AgentAdapter, type Availability, type RunOutcome, type RunRequest } from "../../src/agents/adapters/types.ts";
import type { AgentId, Billing } from "../../src/agents/protocol.ts";

export interface FakeOptions {
  billing?: Billing;
  available?: boolean;
  delayMs?: number;
  /** Review verdicts in order; the last one repeats. */
  verdicts?: ("approve" | "changes_requested")[];
  /** What an implement task writes; return nothing to change no file. */
  edit?: (cwd: string, request: RunRequest) => void;
  fail?: AdapterError;
  hang?: boolean;
  /** Summary text of a successful report. */
  summary?: string;
  handoff?: RunOutcome["report"]["handoff"];
  outcome?: RunOutcome["report"]["outcome"];
}

export class FakeAdapter implements AgentAdapter {
  readonly id: AgentId;
  readonly billing: Billing;
  available_: boolean;
  calls: RunRequest[] = [];
  seenFiles: Record<string, boolean>[] = [];
  active = 0;
  maxActive = 0;
  aborted = 0;
  private verdictIndex = 0;

  private options: FakeOptions;

  constructor(id: AgentId, options: FakeOptions = {}) {
    this.options = options;
    this.id = id;
    this.billing = options.billing ?? "subscription";
    this.available_ = options.available ?? true;
  }

  set(options: Partial<FakeOptions>) { Object.assign(this.options, options); }

  async available(): Promise<Availability> {
    return { ok: this.available_, detail: this.available_ ? "fake" : "fake: off", authentication: this.billing === "per_token" ? "per_token" : "subscription" };
  }

  async run(request: RunRequest): Promise<RunOutcome> {
    this.calls.push(request);
    this.seenFiles.push({ "feature.txt": existsSync(path.join(request.cwd, "feature.txt")) });
    this.active++;
    this.maxActive = Math.max(this.maxActive, this.active);
    try {
      if (this.options.hang || this.options.delayMs) {
        await new Promise<void>((resolve, reject) => {
          const done = () => { this.aborted++; reject(new AdapterError("cancelled", "Cancelled.")); };
          if (request.signal?.aborted) return done();
          request.signal?.addEventListener("abort", done, { once: true });
          if (!this.options.hang) setTimeout(() => { request.signal?.removeEventListener("abort", done); resolve(); }, this.options.delayMs);
        });
      }
      if (this.options.fail) throw this.options.fail;
      const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 100, cacheWriteTokens: 0, provenance: "measured" as const, costBasis: this.billing === "per_token" ? "billed" as const : "list_equivalent" as const, costMicros: 1_000 };
      const base = { usage, billing: this.billing, model: `${this.id}-model`, externalSessionId: `${this.id}-session`, turns: 2, denied: [] as string[] };
      if (request.kind === "review") {
        const verdicts = this.options.verdicts ?? ["approve"];
        const verdict = verdicts[Math.min(this.verdictIndex++, verdicts.length - 1)]!;
        return { ...base, report: { outcome: "done", summary: this.options.summary ?? `Verdict ${verdict}`, followUps: [], review: { verdict, findings: verdict === "approve" ? [] : [{ file: "feature.txt", severity: "major", text: "Handle the empty case" }] } } };
      }
      if (request.kind === "implement") {
        const edit = this.options.edit ?? ((cwd, r) => writeFileSync(path.join(cwd, "feature.txt"), `by ${r.taskId}\n${this.calls.length}\n`));
        edit(request.cwd, request);
      }
      return { ...base, report: { handoff: this.options.handoff, outcome: this.options.outcome ?? "done", summary: this.options.summary ?? "Done.", followUps: [] } };
    } finally {
      this.active--;
    }
  }
}
