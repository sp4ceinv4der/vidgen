// Runs the locally installed Claude Code, which uses the owner's Claude subscription.
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { LlmError, type LlmProvider, type LlmRequest, type LlmResult } from "./types.ts";

const TIME_LIMIT_MS = 20 * 60_000;

export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export type RunClaude = (
  args: string[],
  options: { input?: string; cwd: string; env: NodeJS.ProcessEnv; signal?: AbortSignal },
) => Promise<CommandResult>;

/**
 * With an API key in its environment, Claude Code would bill the API instead of the plan.
 * Variables of an enclosing Claude Code session are dropped too.
 */
export function subscriptionEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(source).filter(
      ([name]) => name === "CLAUDE_CODE_OAUTH_TOKEN" || !/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE$|CLAUDE_EFFORT$)/.test(name),
    ),
  );
}

const run: RunClaude = (args, { input, cwd, env, signal }) =>
  new Promise((resolve, reject) => {
    const limit = AbortSignal.timeout(TIME_LIMIT_MS);
    const child = spawn(process.env.CLAUDE_PATH || "claude", args, {
      cwd,
      env,
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.on("error", () => {}); // reported by close
    child.stdin.end(input);
  });

const replySchema = z.object({
  is_error: z.boolean(),
  subtype: z.string().optional(),
  errors: z.array(z.string()).optional(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(),
  usage: z
    .object({
      input_tokens: z.number(),
      output_tokens: z.number(),
      cache_read_input_tokens: z.number().default(0),
      cache_creation_input_tokens: z.number().default(0),
    })
    .optional(),
  /** Every model that worked on the call, including small helpers Claude Code runs itself. */
  modelUsage: z
    .record(
      z.string(),
      z.object({
        inputTokens: z.number().default(0),
        outputTokens: z.number().default(0),
        cacheReadInputTokens: z.number().default(0),
        cacheCreationInputTokens: z.number().default(0),
      }),
    )
    .default({}),
});

export class ClaudeCodeProvider implements LlmProvider {
  readonly id = "claude-code";
  readonly name = "Claude Code (your subscription)";
  readonly billing = "subscription";
  readonly supportsTemperature = false;
  // The short names mean whatever the installed version maps them to; a full id is exact.
  readonly models = [
    { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
    { id: "opus", name: "Opus" },
    { id: "sonnet", name: "Sonnet" },
    { id: "haiku", name: "Haiku" },
  ];

  private readonly run: RunClaude;

  constructor(options: { run?: RunClaude } = {}) {
    this.run = options.run ?? run;
  }

  async check(): Promise<{ ok: boolean; message: string }> {
    let output: CommandResult;
    try {
      output = await this.run(["auth", "status"], { cwd: os.tmpdir(), env: subscriptionEnvironment() });
    } catch {
      return { ok: false, message: "Claude Code was not found. Install it, or set CLAUDE_PATH." };
    }
    let status: { loggedIn?: boolean; authMethod?: string; subscriptionType?: string };
    try {
      status = JSON.parse(output.stdout);
    } catch {
      return { ok: false, message: "Claude Code did not report whether you are signed in." };
    }
    if (!status.loggedIn) return { ok: false, message: "Claude Code is not signed in. Run: claude auth login" };
    if (status.authMethod !== "claude.ai") {
      return { ok: false, message: "Claude Code is signed in for API billing, not a subscription." };
    }
    return { ok: true, message: `Signed in with a Claude ${status.subscriptionType ?? ""} plan.`.replace("  ", " ") };
  }

  async generate<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    const ready = await this.check();
    if (!ready.ok) throw new LlmError(ready.message, { billed: "no" });

    // An empty folder, so that no project's instructions or files reach the model.
    const folder = await mkdtemp(path.join(os.tmpdir(), "documentary-claude-"));
    let output: CommandResult;
    try {
      const system = path.join(folder, "system.txt");
      await writeFile(system, request.system);
      const { $schema, ...schema } = z.toJSONSchema(request.schema);
      output = await this.run(
        [
          "-p",
          "--model", request.model,
          ...(request.effort ? ["--effort", request.effort] : []),
          "--output-format", "json",
          "--json-schema", JSON.stringify(schema),
          "--system-prompt-file", system,
          "--tools", "",
          "--strict-mcp-config",
          "--setting-sources", "",
          "--disable-slash-commands",
          "--no-session-persistence",
        ],
        {
          input: request.prompt,
          cwd: folder,
          env: { ...subscriptionEnvironment(), CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(request.maxOutputTokens) },
          signal: request.signal,
        },
      );
    } catch (error) {
      throw new LlmError(`Claude Code did not finish: ${(error as Error).message}`, { billed: "no" });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }

    let reply: z.infer<typeof replySchema>;
    try {
      reply = replySchema.parse(JSON.parse(output.stdout));
    } catch {
      const detail = (output.stderr || output.stdout).trim().slice(-500);
      throw new LlmError(`Claude Code failed (exit ${output.code}): ${detail}`, { billed: "no" });
    }
    // Nothing is charged per call, so failures never need the "may have been billed" caution.
    if (reply.is_error) {
      const message =
        reply.result ||
        [reply.subtype, ...(reply.errors ?? [])].filter(Boolean).join(": ") ||
        "Claude Code reported an error.";
      // Dropped connections pass; a used-up plan limit does not.
      const retryable = /connection|overloaded|timed? ?out/i.test(message);
      throw new LlmError(message, { billed: "no", retryable });
    }
    const answer = request.schema.safeParse(reply.structured_output);
    if (!answer.success) {
      throw new LlmError(`The answer did not have the expected form: ${answer.error.message}`, { billed: "no" });
    }
    // `usage` covers only the last turn, so tokens are added up per model. The model that wrote
    // the most is the one that answered.
    const models = Object.entries(reply.modelUsage).sort((a, b) => b[1].outputTokens - a[1].outputTokens);
    const total = (of: (model: (typeof models)[number][1]) => number) =>
      models.reduce((sum, [, model]) => sum + of(model), 0);
    return {
      data: answer.data,
      model: models[0]?.[0] ?? request.model,
      usage: {
        inputTokens: total((m) => m.inputTokens),
        outputTokens: total((m) => m.outputTokens),
        cacheReadTokens: total((m) => m.cacheReadInputTokens),
        cacheWriteTokens: total((m) => m.cacheCreationInputTokens),
      },
    };
  }
}
