// Claude Code through its supported non-interactive mode (`claude -p`), signed in with the owner's own
// account. Nothing here reads or copies credentials. API-key variables are removed from the child's
// environment so the subscription is used; if the stored login is not a subscription the adapter refuses.
import { z } from "zod";
import { reportSchemaFor } from "../report.ts";
import { defaultProfile, profileAllowed, type ExecutionProfile, type TaskKind, type Usage } from "../protocol.ts";
import { buildPrompt } from "../prompt.ts";
import { redactSecrets, runProcess, scrubEnv } from "./process.ts";
import { AdapterError, type AgentAdapter, type Availability, type RunOutcome, type RunRequest } from "./types.ts";

const READ_ONLY = ["Read", "Glob", "Grep", "Bash(git diff:*)", "Bash(git log:*)", "Bash(git show:*)", "Bash(git status:*)"];
const EDIT = ["Edit", "Write"];
const TEST = ["Bash(npm run typecheck:*)", "Bash(npm test:*)", "Bash(node --test:*)"];
/** Tools per execution profile. Anything not listed is refused (nobody can answer a prompt in print mode). No profile has a free shell. */
export const PROFILE_TOOLS: Record<ExecutionProfile, string[]> = {
  read_only: READ_ONLY,
  edit: [...READ_ONLY, ...EDIT],
  edit_and_test: [...READ_ONLY, ...EDIT, ...TEST],
};
export const toolsFor = (kind: TaskKind, profile?: ExecutionProfile) => PROFILE_TOOLS[profile && profileAllowed(kind, profile) ? profile : defaultProfile(kind)];
const NEVER = ["WebFetch", "WebSearch"];

const cliResult = z.looseObject({
  subtype: z.string().optional(),
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  session_id: z.string().optional(),
  num_turns: z.number().optional(),
  total_cost_usd: z.number().optional(),
  structured_output: z.unknown().optional(),
  usage: z.looseObject({
    input_tokens: z.number().default(0), output_tokens: z.number().default(0),
    cache_read_input_tokens: z.number().default(0), cache_creation_input_tokens: z.number().default(0),
  }).optional(),
  modelUsage: z.record(z.string(), z.looseObject({ costUSD: z.number().optional(), costBasis: z.string().optional() })).optional(),
  permission_denials: z.array(z.looseObject({ tool_name: z.string().optional() })).optional(),
});

export interface ClaudeCliOptions {
  /** Executable and fixed leading arguments. Default: ["claude"]. Tests point this at a fake. */
  command?: string[];
  env?: NodeJS.ProcessEnv;
}

export class ClaudeCliAdapter implements AgentAdapter {
  readonly id = "claude-cli" as const;
  readonly billing = "subscription" as const;
  private readonly command: string[];
  private readonly baseEnv: NodeJS.ProcessEnv;

  constructor(options: ClaudeCliOptions = {}) {
    this.command = options.command ?? ["claude"];
    this.baseEnv = options.env ?? process.env;
  }

  async available(): Promise<Availability> {
    const env = scrubEnv(this.baseEnv);
    try {
      const version = await runProcess({ command: [...this.command, "--version"], cwd: process.cwd(), env, timeoutMs: 15_000 });
      if (version.code !== 0) return { ok: false, detail: "claude --version failed", authentication: "none" };
      const status = await runProcess({ command: [...this.command, "auth", "status"], cwd: process.cwd(), env, timeoutMs: 15_000 });
      const parsed = z.looseObject({ loggedIn: z.boolean().optional(), authMethod: z.string().optional() }).safeParse(safeJson(status.stdout));
      if (!parsed.success || !parsed.data.loggedIn) return { ok: false, detail: "Not signed in. Run `claude` once and log in with your account.", authentication: "none" };
      if (parsed.data.authMethod !== "claude.ai") {
        return { ok: false, detail: `Signed in with "${parsed.data.authMethod}", not a subscription account; refusing to risk API charges.`, authentication: "per_token" };
      }
      return { ok: true, detail: version.stdout.trim().slice(0, 60), authentication: "subscription" };
    } catch (error) {
      return { ok: false, detail: error instanceof AdapterError ? error.message : "unavailable", authentication: "none" };
    }
  }

  async run(request: RunRequest): Promise<RunOutcome> {
    // The CLI cannot resolve the "$schema" URL zod adds, so it is dropped.
    const { $schema: _omit, ...jsonSchema } = z.toJSONSchema(reportSchemaFor(request.kind), { io: "input" });
    const schema = JSON.stringify(jsonSchema);
    const tools = toolsFor(request.kind, request.spec.profile);
    const args = [
      "-p", "--output-format", "json", "--json-schema", schema,
      "--permission-mode", tools.includes("Edit") ? "acceptEdits" : "dontAsk",
      "--allowedTools", tools.join(","),
      "--disallowedTools", NEVER.join(","),
      "--max-turns", String(request.maxTurns),
      ...(request.model ? ["--model", request.model] : []),
      ...(request.resumeSessionId ? ["--resume", request.resumeSessionId] : []),
    ];
    const prompt = buildPrompt(request.kind, request.spec, request.attachment);
    // The prompt travels on stdin, not argv: no length limit, no quoting differences between macOS and Windows.
    const done = await runProcess({
      command: [...this.command, ...args], cwd: request.cwd, input: prompt, env: scrubEnv(this.baseEnv),
      timeoutMs: request.timeoutMs, signal: request.signal,
    });

    const json = cliResult.safeParse(safeJson(done.stdout));
    if (!json.success) throw new AdapterError("crash", `claude exited with code ${done.code} and no result. ${redactSecrets(done.stderr).slice(-300)}`.trim());
    const out = json.data;
    const usage = toUsage(out);
    const text = out.result ?? "";

    if (out.is_error || (out.subtype && out.subtype !== "success" && out.subtype !== "error_max_turns")) {
      if (/log ?in|authenticat|unauthori[sz]ed|\b401\b|credential/i.test(text)) throw new AdapterError("auth", "Claude Code is not signed in.", usage);
      if (/limit|quota|rate|overloaded|\b429\b|usage/i.test(text)) throw new AdapterError("limit", `Claude Code reported a usage limit: ${text.slice(0, 200)}`, usage);
      throw new AdapterError("crash", `Claude Code failed (${out.subtype ?? "error"}): ${redactSecrets(text).slice(0, 300)}`, usage);
    }

    const denied = [...new Set((out.permission_denials ?? []).map((d) => d.tool_name ?? "unknown"))];
    const model = Object.keys(out.modelUsage ?? {})[0] ?? (request.model || "claude");
    const base = { billing: this.billing, model, usage, externalSessionId: out.session_id, turns: out.num_turns ?? 0, denied };

    if (out.subtype === "error_max_turns") {
      return { ...base, report: { outcome: "blocked", summary: `Stopped after ${request.maxTurns} turns without finishing.`, followUps: [] } };
    }
    const report = reportSchemaFor(request.kind).safeParse(out.structured_output);
    if (!report.success) {
      return { ...base, report: { outcome: "blocked", summary: `No structured report returned. Last message: ${text.slice(0, 600)}`, followUps: [] } };
    }
    return { ...base, report: { ...report.data, summary: report.data.summary.slice(0, 1_500) } };
  }
}

function toUsage(out: z.infer<typeof cliResult>): Usage {
  if (!out.usage) return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, provenance: "unknown", costBasis: "none", costMicros: null };
  const listed = Object.values(out.modelUsage ?? {}).some((m) => m.costBasis === "list");
  return {
    inputTokens: out.usage.input_tokens, outputTokens: out.usage.output_tokens,
    cacheReadTokens: out.usage.cache_read_input_tokens, cacheWriteTokens: out.usage.cache_creation_input_tokens,
    provenance: "measured",
    // The CLI says its figure is a list price. A subscription seat is not charged it.
    costBasis: out.total_cost_usd !== undefined && listed ? "list_equivalent" : "none",
    costMicros: out.total_cost_usd !== undefined && listed ? Math.round(out.total_cost_usd * 1e6) : null,
  };
}

function safeJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}
