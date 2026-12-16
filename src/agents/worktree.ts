// Isolated git worktrees for coding agents. One worktree and one branch per task, so concurrent tasks cannot
// overwrite each other and the main checkout is never touched. Merging is NOT done here: it needs the owner.
import { execFile } from "node:child_process";
import { mkdirSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { ROOT_DIR } from "../paths.ts";
import type { AgentsConfig } from "./protocol.ts";

const run = promisify(execFile);
export class WorktreeError extends Error {}

/** Resolves an allowlisted repository (relative to the application root). Anything else is refused. */
export function approvedRepo(config: Pick<AgentsConfig, "repos">, requested = "."): string {
  if (!config.repos.includes(requested)) throw new WorktreeError(`Repository "${requested}" is not on the allowlist.`);
  const root = path.resolve(ROOT_DIR, requested);
  const rel = path.relative(ROOT_DIR, root);
  if (rel.startsWith("..") || path.isAbsolute(rel)) throw new WorktreeError("Repository is outside the application root.");
  return root;
}

async function git(cwd: string, args: string[], input?: string) {
  try {
    const child = run("git", args, { cwd, maxBuffer: 20_000_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    if (input !== undefined) child.child.stdin?.end(input);
    return (await child).stdout;
  } catch (error) {
    const e = error as { stderr?: string; message: string };
    throw new WorktreeError(`git ${args[0]} failed: ${(e.stderr || e.message).trim().slice(0, 300)}`);
  }
}

export async function containsCommit(repoRoot: string, ancestor: string, descendant: string): Promise<boolean> {
  try {
    await git(repoRoot, ["--no-replace-objects", "merge-base", "--is-ancestor", ancestor, descendant]);
    return true;
  } catch {
    return false;
  }
}

export interface Worktree {
  /** Data-directory-relative, "/" separators: what the database stores. */
  relativePath: string;
  absolutePath: string;
  branch: string;
  baseCommit: string;
}

const safeId = (id: string) => /^[\w-]{8,64}$/.test(id);

export async function createWorktree(options: { repoRoot: string; dataDir: string; taskId: string; baseRef?: string; detach?: boolean }): Promise<Worktree> {
  if (!safeId(options.taskId)) throw new WorktreeError("Invalid task id.");
  const relativePath = `agent-worktrees/${options.taskId}`;
  const absolutePath = path.join(options.dataDir, ...relativePath.split("/"));
  const branch = `agent/${options.taskId.slice(0, 8)}`;
  const baseCommit = (await git(options.repoRoot, ["rev-parse", "--verify", `${options.baseRef ?? "HEAD"}^{commit}`])).trim();
  mkdirSync(path.dirname(absolutePath), { recursive: true });
  // Read-only tasks get a detached checkout: tracked files only, no branch, nothing to merge.
  await git(options.repoRoot, options.detach ? ["worktree", "add", "--detach", absolutePath, baseCommit] : ["worktree", "add", "-b", branch, absolutePath, baseCommit]);
  return { relativePath, absolutePath: realpathSync(absolutePath), branch: options.detach ? "" : branch, baseCommit };
}

/** Paths changed against the base, including new files, as repository-relative "/" paths. */
export async function changedFiles(worktree: string, baseCommit: string): Promise<string[]> {
  await git(worktree, ["add", "-A"]);
  const out = await git(worktree, ["diff", "--cached", "--name-only", "-z", baseCommit]);
  return out.split("\0").filter(Boolean);
}

/** Unified diff of everything the agent changed, new files included. Leaves the work staged, not committed. */
export async function diffAgainstBase(worktree: string, baseCommit: string): Promise<string> {
  await git(worktree, ["add", "-A"]);
  return git(worktree, ["diff", "--cached", "--no-color", baseCommit]);
}

/** Records the agent's work on its own branch so it survives cleanup. Hooks are skipped on purpose. */
export async function commitWork(worktree: string, message: string): Promise<string | undefined> {
  await git(worktree, ["add", "-A"]);
  const status = await git(worktree, ["status", "--porcelain"]);
  if (!status.trim()) return undefined;
  await git(worktree, ["-c", "user.name=Flibustier agent", "-c", "user.email=agent@localhost", "commit", "--no-verify", "-m", message.slice(0, 200)]);
  return (await git(worktree, ["rev-parse", "HEAD"])).trim();
}

/** Removes the working directory; the branch stays until the owner merges or deletes it. */
export async function removeWorktree(repoRoot: string, worktree: string): Promise<void> {
  try {
    await git(repoRoot, ["worktree", "remove", "--force", worktree]);
  } catch {
    rmSync(worktree, { recursive: true, force: true });
    await git(repoRoot, ["worktree", "prune"]);
  }
}
