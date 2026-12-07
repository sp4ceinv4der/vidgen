import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

export type FfmpegTool = "ffmpeg" | "ffprobe";

export function ffmpegPath(tool: FfmpegTool): string {
  return process.env[`${tool.toUpperCase()}_PATH`] || tool;
}

/**
 * Runs without a shell, so arguments need no platform-specific quoting. The process is killed
 * when the signal aborts or the time limit passes.
 */
export async function runTool(
  tool: FfmpegTool,
  args: string[],
  signal?: AbortSignal,
  timeoutMs = 10 * 60_000,
): Promise<string> {
  return (await runToolWithLog(tool, args, signal, timeoutMs)).stdout;
}

/** Also returns what the tool reported on stderr, where analysis filters write their results. */
export async function runToolWithLog(
  tool: FfmpegTool,
  args: string[],
  signal?: AbortSignal,
  timeoutMs = 10 * 60_000,
): Promise<{ stdout: string; stderr: string }> {
  try {
    return await exec(ffmpegPath(tool), args, {
      signal,
      timeout: Math.ceil(timeoutMs),
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    const failure = error as Error & { code?: number | string; killed?: boolean; stderr?: string };
    if (failure.name === "AbortError") throw new Error(`${tool} was cancelled`);
    if (failure.code === "ENOENT") throw new Error(`${tool} was not found; install FFmpeg or set ${tool.toUpperCase()}_PATH`);
    // The default message repeats the whole command line; the end of stderr says what went wrong.
    const reason = failure.killed ? `timed out after ${Math.round(timeoutMs / 1000)}s` : `exited with ${failure.code}`;
    throw new Error(`${tool} ${reason}: ${(failure.stderr ?? failure.message).trim().slice(-1500)}`);
  }
}
