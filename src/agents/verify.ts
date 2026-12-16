// Local owner entry point. Keep this runner outside the MCP import graph.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdtemp, mkdir, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { agentTasks } from "../db/schema.ts";
import { getAgentsConfig } from "./config.ts";
import { PROTECTED } from "./protect.ts";
import { taskResult, type VerificationResult } from "./protocol.ts";
import { getTask, TaskError } from "./store.ts";
import { classifyCheck, verificationStatus } from "./verification-status.ts";

const exec = promisify(execFile);
const COMMANDS = {
  typecheck: "node node_modules/typescript/bin/tsc && node node_modules/typescript/bin/tsc -p web",
  test: 'node --test --test-reporter=tap "tests/**/*.test.ts"',
} as const;

// The image is prepared by the owner, with a matching lockfile and offline dependencies.
const SETUP = `
set -eu
mkdir -p /tmp/project /tmp/home /tmp/data
cd /tmp/project
if ! tar -xf /snapshot.tar ||
   ! cmp -s package-lock.json /opt/verification/package-lock.json ||
   ! test -f /opt/verification/node_modules/typescript/bin/tsc; then
  echo 'verification prerequisites unavailable'
  exit 78
fi
ln -s /opt/verification/node_modules node_modules
`;

export async function verifyTask(db: Db, repoRoot: string, id: string, commit: string, image?: string): Promise<VerificationResult> {
  const task = getTask(db, id);
  const result = taskResult.safeParse(task?.result);
  if (!task || task.agent !== "codex-cli" || task.kind !== "implement" ||
      !["succeeded", "failed"].includes(task.status) || !result.success ||
      !/^[a-f0-9]{40}$/.test(commit) || result.data.commit !== commit) {
    throw new TaskError("Specify the exact recorded commit of a finished Codex implementation.");
  }
  if (image !== undefined && !/^sha256:[a-f0-9]{64}$/.test(image)) throw new TaskError("Specify a trusted local Docker image ID.");
  if (getAgentsConfig(db).emergencyStop) throw new TaskError("Emergency stop is on.");

  const scratch = await mkdtemp(path.join(tmpdir(), "flibustier-verify-"));
  const startedAt = Date.now();
  const checkout = path.join(scratch, "project");
  let linked = false;
  const checks: VerificationResult["checks"] = [];
  try {
    const home = path.join(scratch, "home");
    const data = path.join(scratch, "data");
    const temp = path.join(scratch, "temp");
    const hooks = path.join(scratch, "hooks");
    await Promise.all([home, data, temp, hooks].map((dir) => mkdir(dir)));
    const env = {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: home,
      USERPROFILE: home,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: path.join(home, "gitconfig"),
      GIT_NO_REPLACE_OBJECTS: "1",
      DOCKER_CONFIG: home,
      DOCUMENTARY_DATA_DIR: data,
      TMPDIR: temp, TEMP: temp, TMP: temp,
      XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, XDG_DATA_HOME: home,
      ...(process.env.DOCUMENTARY_MODEL_DIR && { DOCUMENTARY_MODEL_DIR: path.resolve(process.env.DOCUMENTARY_MODEL_DIR) }),
      ...(process.env.PLAYWRIGHT_BROWSERS_PATH && { PLAYWRIGHT_BROWSERS_PATH: path.resolve(process.env.PLAYWRIGHT_BROWSERS_PATH) }),
    };
    const options = { cwd: repoRoot, env, timeout: 30_000, maxBuffer: 8_000_000 };
    const archive = path.join(scratch, "snapshot.tar");
    let ready = false;
    let reason = "Could not prepare a supported commit snapshot.";
    try {
      // Attribute changes could cause git archive to omit or rewrite tracked content.
      const { stdout } = await exec("git", ["diff", "--no-ext-diff", "--name-only", task.baseCommit ?? commit, commit,
        "--", ".gitattributes", ":(glob)**/.gitattributes"], options);
      const { stdout: tree } = await exec("git", ["ls-tree", "-rz", commit], options);
      const unsupported = tree.split("\0").filter(Boolean).some((entry) => {
        const file = entry.slice(entry.indexOf("\t") + 1);
        return entry.startsWith("160000 ") || entry.startsWith("120000 ") || PROTECTED.test(file);
      });
      if (!stdout.trim() && !unsupported) {
        if (image) {
          await exec("git", ["archive", "--format=tar", "-o", archive, commit], options);
        } else {
          await exec("git", ["-c", `core.hooksPath=${hooks}`, "worktree", "add", "--detach", checkout, commit], options);
          linked = true;
          reason = "Matching local lockfile and installed dependencies are required.";
          const dependencies = path.join(repoRoot, "node_modules");
          const lock = await readFile(path.join(checkout, "package-lock.json"));
          const installedLock = await readFile(path.join(repoRoot, "package-lock.json"));
          if (lock.equals(installedLock)) {
            await access(path.join(dependencies, "typescript", "bin", "tsc"));
            await symlink(dependencies, path.join(checkout, "node_modules"), "junction");
            ready = true;
          }
        }
        if (image) ready = true;
      }
    } catch {
      // Git diagnostics may contain local paths. Persist a fixed explanation.
    }
    for (const command of ["typecheck", "test"] as const) {
      if (!ready || getAgentsConfig(db).emergencyStop) {
        checks.push({ command, status: "blocked", exitCode: null, note: ready ? "Emergency stop is on." : reason });
        continue;
      }
      const checkStartedAt = Date.now();
      if (!image) {
        const abort = new AbortController();
        const watch = setInterval(() => {
          if (getAgentsConfig(db).emergencyStop) abort.abort();
        }, 500);
        try {
          const run = (args: string[]) => exec(process.execPath, args, {
            ...options, cwd: checkout, timeout: 20 * 60_000, signal: abort.signal,
          });
          const args = command === "typecheck" ? ["node_modules/typescript/bin/tsc"] :
            ["--test", "--test-reporter=tap", "tests/**/*.test.ts"];
          const { stdout } = await run(args);
          if (command === "typecheck") await run([...args, "-p", "web"]);
          checks.push({ ...classifyCheck(command, 0, stdout), durationMs: Date.now() - checkStartedAt });
        } catch (error) {
          const e = error as { code?: unknown; stdout?: string; stderr?: string };
          checks.push({
            ...classifyCheck(command, typeof e.code === "number" ? e.code : null, `${e.stdout ?? ""}\n${e.stderr ?? ""}`),
            durationMs: Date.now() - checkStartedAt,
          });
        } finally {
          clearInterval(watch);
        }
        continue;
      }
      const name = `flibustier-verify-${randomUUID()}`;
      try {
        const { stdout } = await exec("docker", ["run", "--rm", "--name", name, "--pull=never", "--network=none",
          "--cap-drop=ALL", "--security-opt=no-new-privileges", "--init",
          "--mount", `type=bind,source=${archive},target=/snapshot.tar,readonly`,
          "--entrypoint", "/bin/sh", image, "-c",
          // Clear image ENV as well as the host environment. Keep runtime files inside the container.
          'exec env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/tmp/home TMPDIR=/tmp DOCUMENTARY_DATA_DIR=/tmp/data ' +
          'DOCUMENTARY_MODEL_DIR=/opt/verification/models PLAYWRIGHT_BROWSERS_PATH=/opt/verification/browsers sh -c "$1"',
          "verify", SETUP + COMMANDS[command]], { ...options, timeout: 20 * 60_000 });
        checks.push(classifyCheck(command, 0, stdout));
      } catch (error) {
        const e = error as { code?: unknown; stdout?: string; stderr?: string };
        checks.push(classifyCheck(command, typeof e.code === "number" ? e.code : null, `${e.stdout ?? ""}\n${e.stderr ?? ""}`));
        await exec("docker", ["rm", "-f", name], options).catch(() => {});
      }
    }
  } finally {
    try {
      if (linked) await exec("git", ["worktree", "remove", "--force", checkout], {
        cwd: repoRoot,
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: path.join(scratch, "home") },
        timeout: 30_000,
      });
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  const verification: VerificationResult = { commit, ...(image && { image }), backend: image ? "docker" : "native", startedAt, status: verificationStatus(checks), finishedAt: Date.now(), checks };
  const updated = db.update(agentTasks)
    .set({ result: sql`json_set(${agentTasks.result}, '$.verification', json(${JSON.stringify(verification)}))` })
    .where(and(eq(agentTasks.id, id), sql`json_extract(${agentTasks.result}, '$.commit') = ${commit}`)).run();
  if (!updated.changes) throw new TaskError("Task commit changed during verification.");
  return verification;
}
