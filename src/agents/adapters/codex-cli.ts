// Codex CLI through its supported non-interactive mode (`codex exec`), signed in with the owner's ChatGPT account.
// Nothing here reads or copies credentials (~/.codex/auth.json is never opened). API-key variables are removed
// from the child's environment and an API-key login is refused, so the subscription is what gets used.
//
// Safety shape, for every run: `--sandbox`-equivalent from the execution profile, approval policy "never" (an
// approval request is refused at once, nobody can answer it), network off inside the sandbox, the user's config
// file ignored (it could widen the sandbox), and never the bypass flag. The run directory is the task worktree.
import { z } from "zod";
import { reportSchemaFor } from "../report.ts";
import { defaultProfile, profileAllowed, type ExecutionProfile, type TaskKind, type Usage } from "../protocol.ts";
import { buildPrompt } from "../prompt.ts";
import { redactSecrets, runProcess, scrubEnv } from "./process.ts";
import { AdapterError, type AgentAdapter, type Availability, type RunOutcome, type RunRequest } from "./types.ts";

export type CodexSandbox = "read-only" | "workspace-write";
/**
 * Sandbox per execution profile. Codex has no command allow-list like Claude's, so `edit_and_test` is the same
 * sandbox as `edit`: writes only inside the worktree, no network. Tests can run (they are ordinary commands in
 * that sandbox) but the restriction is the sandbox, not a list of permitted commands.
 */
export const PROFILE_SANDBOX: Record<ExecutionProfile, CodexSandbox> = {
  read_only: "read-only",
  edit: "workspace-write",
  edit_and_test: "workspace-write",
};
export const sandboxFor = (kind: TaskKind, profile?: ExecutionProfile): CodexSandbox =>
  PROFILE_SANDBOX[profile && profileAllowed(kind, profile) ? profile : defaultProfile(kind)];

export const REASONING_EFFORTS = ["minimal", "low", "medium", "high", "xhigh"] as const;
export const DEFAULT_EFFORT = "low";

const usageSchema = z.looseObject({
  input_tokens: z.number().default(0),
  cached_input_tokens: z.number().default(0),
  cache_write_input_tokens: z.number().default(0),
  output_tokens: z.number().default(0),
  reasoning_output_tokens: z.number().default(0),
});
const eventSchema = z.looseObject({
  type: z.string(),
  thread_id: z.string().optional(),
  message: z.string().optional(),
  error: z.looseObject({ message: z.string().optional() }).optional(),
  usage: usageSchema.optional(),
  item: z.looseObject({ type: z.string().optional(), text: z.string().optional(), status: z.string().optional() }).optional(),
});

/** Folds a JSONL stream into what the adapter needs. Fed chunk by chunk; a partial last line waits for its newline. */
export class CodexStream {
  threadId?: string;
  finalMessage = "";
  errors: string[] = [];
  turns = 0;
  denied: string[] = [];
  usage = { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0, seen: false };
  malformed = 0;
  private buffer = "";

  push(chunk: string) {
    this.buffer += chunk;
    let at: number;
    while ((at = this.buffer.indexOf("\n")) >= 0) {
      this.line(this.buffer.slice(0, at));
      this.buffer = this.buffer.slice(at + 1);
    }
  }
  end() {
    if (this.buffer.trim()) this.line(this.buffer);
    this.buffer = "";
  }
  private line(raw: string) {
    const text = raw.trim();
    if (!text) return;
    let json: unknown;
    try { json = JSON.parse(text); } catch { this.malformed++; return; }
    const event = eventSchema.safeParse(json);
    if (!event.success) { this.malformed++; return; }
    const e = event.data;
    if (e.type === "thread.started" && e.thread_id) this.threadId = e.thread_id;
    else if (e.type === "item.completed" && e.item) {
      if (e.item.type === "agent_message" && e.item.text !== undefined) this.finalMessage = e.item.text;
      if (e.item.status === "declined") this.denied.push(e.item.type ?? "unknown");
    } else if (e.type === "turn.completed") {
      this.turns++;
      if (e.usage) {
        this.usage.seen = true;
        this.usage.input += e.usage.input_tokens; this.usage.cached += e.usage.cached_input_tokens;
        this.usage.cacheWrite += e.usage.cache_write_input_tokens; this.usage.output += e.usage.output_tokens;
        this.usage.reasoning += e.usage.reasoning_output_tokens;
      }
    } else if (e.type === "turn.failed" || e.type === "error") {
      const message = e.error?.message ?? e.message;
      if (message) this.errors.push(message);
    }
  }
  toUsage(): Usage {
    const u = this.usage;
    if (!u.seen) return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, provenance: "unknown", costBasis: "none", costMicros: null };
    // Codex reports input_tokens including the cached part; store the uncached part so nothing is counted twice.
    // Reasoning tokens are already inside output_tokens. Codex reports no price, so none is invented.
    return { inputTokens: Math.max(0, u.input - u.cached), outputTokens: u.output, cacheReadTokens: u.cached, cacheWriteTokens: u.cacheWrite, provenance: "measured", costBasis: "none", costMicros: null };
  }
}

/** The agent's final message is asked to be the JSON report; tolerate a code fence or short surrounding text. */
export function extractJson(text: string): unknown {
  const candidates = [text.trim(), /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1], text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)];
  for (const c of candidates) {
    if (!c) continue;
    try { return JSON.parse(c); } catch { /* try the next */ }
  }
  return undefined;
}

export interface CodexCliOptions {
  /** Executable and fixed leading arguments. Default: ["codex"]. Tests point this at a fake. */
  command?: string[];
  env?: NodeJS.ProcessEnv;
}

export class CodexCliAdapter implements AgentAdapter {
  readonly id = "codex-cli" as const;
  readonly billing = "subscription" as const;
  private readonly command: string[];
  private readonly baseEnv: NodeJS.ProcessEnv;

  constructor(options: CodexCliOptions = {}) {
    this.command = options.command ?? ["codex"];
    this.baseEnv = options.env ?? process.env;
  }

  async available(): Promise<Availability> {
    const env = scrubEnv(this.baseEnv);
    try {
      const version = await runProcess({ command: [...this.command, "--version"], cwd: process.cwd(), env, timeoutMs: 15_000 });
      if (version.code !== 0) return { ok: false, detail: "codex --version failed", authentication: "none" };
      const login = await runProcess({ command: [...this.command, "login", "status"], cwd: process.cwd(), env, timeoutMs: 15_000 });
      const said = `${login.stdout}\n${login.stderr}`;
      if (/api key/i.test(said)) return { ok: false, detail: "Signed in with an API key, not a ChatGPT account; refusing to risk API charges.", authentication: "per_token" };
      if (login.code !== 0 || !/chatgpt/i.test(said)) return { ok: false, detail: "Not signed in. Run `codex login` and choose your ChatGPT account.", authentication: "none" };
      return { ok: true, detail: version.stdout.trim().slice(0, 60), authentication: "subscription" };
    } catch (error) {
      return { ok: false, detail: error instanceof AdapterError ? error.message : "unavailable", authentication: "none" };
    }
  }

  /** The exact arguments for a run. Exposed so tests can assert the safety flags without a process. */
  buildArgs(request: Pick<RunRequest, "kind" | "spec" | "model" | "resumeSessionId" | "options">): string[] {
    const effort = request.options?.reasoningEffort || DEFAULT_EFFORT;
    if (!(REASONING_EFFORTS as readonly string[]).includes(effort)) throw new AdapterError("crash", `Unknown reasoning effort "${effort}". Use one of ${REASONING_EFFORTS.join(", ")}.`);
    const sandbox = sandboxFor(request.kind, request.spec.profile);
    return [
      "exec", ...(request.resumeSessionId ? ["resume", request.resumeSessionId] : []),
      "--json", "--skip-git-repo-check", "--ignore-user-config",
      // -c works the same for a fresh run and for `resume`, which has no --sandbox flag.
      "-c", `sandbox_mode="${sandbox}"`,
      "-c", 'approval_policy="never"',
      ...(sandbox === "workspace-write" ? ["-c", "sandbox_workspace_write.network_access=false"] : []),
      "-c", `model_reasoning_effort="${effort}"`,
      ...(request.model ? ["-m", request.model] : []),
      "-", // prompt on stdin
    ];
  }

  async run(request: RunRequest): Promise<RunOutcome> {
    const args = this.buildArgs(request);
    if (request.model) {
      const catalog = await runProcess({
        command: [...this.command, "debug", "models", "--bundled"],
        cwd: request.cwd, env: scrubEnv(this.baseEnv), timeoutMs: 15_000, signal: request.signal,
        maxStdout: 8_000_000,
      });
      const schema = z.object({ models: z.array(z.object({
        slug: z.string(), supported_reasoning_levels: z.array(z.object({ effort: z.string() })),
      })) });
      let supported = false;
      if (catalog.code === 0) {
        try {
          supported = schema.parse(JSON.parse(catalog.stdout)).models.some((entry) =>
            entry.slug === request.model && entry.supported_reasoning_levels.some(
              (level) => level.effort === (request.options?.reasoningEffort ?? DEFAULT_EFFORT)));
        } catch { /* An unavailable or unreadable catalog cannot validate a model pin. */ }
      }
      if (!supported) throw new AdapterError("bad_output", "Codex model or effort is absent from the installed CLI's bundled catalog. Use the tool default or a supported pair.");
    }
    const prompt = `${buildPrompt(request.kind, request.spec, request.attachment, true)}\n\n${jsonInstruction(request.kind)}`;
    const stream = new CodexStream();
    let failure: unknown;
    let code: number | null = null;
    let stderr = "";
    try {
      const done = await runProcess({
        command: [...this.command, ...args], cwd: request.cwd, input: prompt, env: scrubEnv(this.baseEnv),
        timeoutMs: request.timeoutMs, signal: request.signal, onStdout: (chunk) => stream.push(chunk),
      });
      code = done.code; stderr = done.stderr;
    } catch (error) {
      failure = error;
    }
    stream.end();
    const usage = stream.toUsage();
    if (failure instanceof AdapterError) throw new AdapterError(failure.kind, failure.message, failure.usage ?? (stream.usage.seen ? usage : undefined));
    if (failure) throw failure;

    const problem = stream.errors.join(" ") || (code !== 0 && !stream.finalMessage ? redactSecrets(stderr).slice(-300) : "");
    if (problem) {
      if (/log ?in|authenticat|unauthori[sz]ed|\b401\b|sign(ed)? in|token.*(expired|invalid|revoked)/i.test(problem)) throw new AdapterError("auth", "Codex is not signed in.", usage);
      if (/credits|usage limit|quota|rate.?limit|\b429\b|limit reached|too many requests|try again (at|in|later)/i.test(problem)) throw new AdapterError("limit", `Codex reported a usage limit: ${redactSecrets(problem).slice(0, 200)}`, usage);
      throw new AdapterError("crash", `Codex failed: ${redactSecrets(problem).slice(0, 300)}`, usage);
    }
    if (!stream.finalMessage) throw new AdapterError("crash", `Codex exited with code ${code} and no answer.`, usage);

    const model = request.model || "(tool default)";
    const base = { billing: this.billing, model, usage, externalSessionId: stream.threadId, turns: stream.turns, denied: stream.denied };
    const report = reportSchemaFor(request.kind).safeParse(extractJson(stream.finalMessage));
    if (!report.success) {
      return { ...base, report: { outcome: "blocked", summary: `No valid structured report returned. Last message: ${redactSecrets(stream.finalMessage).slice(0, 600)}`, followUps: [] } };
    }
    return { ...base, report: { ...report.data, summary: report.data.summary.slice(0, 1_500) } };
  }
}

/** Codex's own schema mode is strict about optional fields, so the shape is requested in the prompt and checked here. */
function jsonInstruction(kind: TaskKind): string {
  const { $schema: _omit, ...schema } = z.toJSONSchema(reportSchemaFor(kind), { io: "input" });
  return `Your final message must be one JSON object and nothing else, matching this JSON Schema:\n${JSON.stringify(schema)}`;
}
