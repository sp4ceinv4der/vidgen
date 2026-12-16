// Local owner command. Confirmation pins the worktree to an immutable, checked commit.
import type { Db } from "../db/client.ts";
import type { TaskResult, TaskSpec } from "./protocol.ts";
import { codeDependencies, getTask, isApproved, TaskError, updateTask } from "./store.ts";
import { containsCommit } from "./worktree.ts";

export async function approveMergedBaseline(db: Db, repoRoot: string, id: string, commit: string) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new TaskError("Specify the full merged baseline commit SHA.");
  const task = getTask(db, id);
  if (!task || !["created", "queued"].includes(task.status) || task.worktreePath) {
    throw new TaskError("The dependent task must be waiting without a worktree.");
  }
  const deps = codeDependencies(db, task);
  if (!deps.length) throw new TaskError("This task has no prerequisites requiring a merged baseline.");
  if (!await containsCommit(repoRoot, commit, "HEAD")) throw new TaskError("The baseline must already be in the local checkout's history.");
  for (const dep of deps) {
    const prerequisite = getTask(db, dep.id);
    const result = prerequisite?.result as TaskResult | null | undefined;
    if (prerequisite?.status !== "succeeded" || !result?.commit || result.verification?.commit !== result.commit ||
      result.verification.status !== "passed" || !isApproved(db, dep.id, "merge") ||
      !await containsCommit(repoRoot, result.commit, commit)) {
      throw new TaskError(`Prerequisite ${dep.id} needs exact-commit verification, owner merge approval and inclusion in the baseline.`);
    }
  }
  return db.transaction(() => {
    const current = getTask(db, id);
    if (!current || !["created", "queued"].includes(current.status) || current.worktreePath ||
      (current.spec as TaskSpec).mergedBase) throw new TaskError("The task already started or has a confirmed baseline.");
    updateTask(db, id, { spec: { ...(current.spec as TaskSpec), mergedBase: commit } });
    return { taskId: id, mergedBase: commit };
  }, { behavior: "immediate" });
}
