// Child-process helpers shared by the CLI adapters: a scrubbed environment, a bounded run with timeout and
// cancellation, and a process-tree kill that works on macOS, Linux and Windows. No shell is ever involved.
import { execFile, spawn } from "node:child_process";
import { AdapterError } from "./types.ts";

/** Variables that could silently switch a CLI from the user's subscription to paid API access, or leak secrets. */
const BLOCKED = /(^|_)(API_KEY|AUTH_TOKEN|ACCESS_TOKEN|SECRET|PASSWORD|CREDENTIALS?)$|^CLAUDE_CODE_USE_|^ANTHROPIC_(BASE_URL|BEDROCK|VERTEX|FOUNDRY)|^(CONTROL_PLANE|OPENAI|GEMINI|GOOGLE_APPLICATION|AWS_BEARER|XAI|ELEVENLABS)_/i;

export function scrubEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) if (value !== undefined && !BLOCKED.test(key)) clean[key] = value;
  clean.GIT_TERMINAL_PROMPT = "0";
  clean.CI = "1";
  return clean;
}

/** Removes anything that looks like a key from text that may be stored or shown. */
export const redactSecrets = (text: string) => text.replace(/\b(sk|rk|pk)-[\w-]{12,}|\b[\w-]{20,}\.[\w-]{20,}\.[\w-]{20,}\b/g, "[redacted]");

export function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === "win32") {
    execFile("taskkill", ["/pid", String(pid), "/T", "/F"], () => {});
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
  }
}

export interface RunProcessOptions {
  command: string[];
  cwd: string;
  input?: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  signal?: AbortSignal;
  maxStdout?: number;
  /** Called with each stdout chunk as it arrives, for adapters that parse a JSONL stream incrementally. */
  onStdout?: (chunk: string) => void;
}
export interface ProcessResult { code: number | null; stdout: string; stderr: string }

export function runProcess(options: RunProcessOptions): Promise<ProcessResult> {
  const [file, ...args] = options.command;
  if (!file) throw new AdapterError("unavailable", "No command configured.");
  if (options.signal?.aborted) return Promise.reject(new AdapterError("cancelled", "Cancelled before start."));
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true });
    const limit = options.maxStdout ?? 8_000_000;
    let stdout = "";
    let stderr = "";
    let failure: AdapterError | undefined;
    const stop = (error: AdapterError) => { failure ??= error; killTree(child.pid); };
    const timer = setTimeout(() => stop(new AdapterError("timeout", `Timed out after ${Math.round(options.timeoutMs / 1000)}s.`)), options.timeoutMs);
    const onAbort = () => stop(new AdapterError("cancelled", "Cancelled."));
    options.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
      options.onStdout?.(chunk);
      if (stdout.length > limit) stop(new AdapterError("bad_output", "Output exceeded the size limit."));
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-4_000); });
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(new AdapterError("unavailable", error.code === "ENOENT" ? `"${file}" was not found.` : error.message));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      if (failure) reject(failure);
      else resolve({ code, stdout, stderr });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(options.input ?? "");
  });
}
