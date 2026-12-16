import type { Command } from "commander";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { openDatabase, type Db } from "../db/client.ts";
import { agentApprovals, agentMessages } from "../db/schema.ts";
import { JobQueue } from "../jobs/queue.ts";
import { resolveDataDir } from "../paths.ts";
import { handoffSchema } from "../planning/handoff.ts";
import { REASONING_EFFORTS } from "./adapters/codex-cli.ts";
import { getAgentsConfig } from "./config.ts";
import { setAgentsConfig } from "./config-write.ts";
import { createReviewedChange, Orchestrator } from "./orchestrator.ts";
import { agentId, complexity, reasoningEffort, taskKind, taskSpec, type TaskKind } from "./protocol.ts";
import { createTask, getTask, listTasks, summarizeTask, usageReport } from "./store.ts";
import { previewHandoff, importHandoff } from "./handoff.ts";
import { verifyTask } from "./verify.ts";
import { approveMergedBaseline } from "./baseline.ts";
import { approvedRepo } from "./worktree.ts";

const collect = (value: string, all: string[] = []) => [...all, value];

/** Local controls for agent tasks. Approving (merge, dispatch, paid) is deliberately not here: it is a studio action. */
export function agentsCommands(program: Command) {
  const group = program.command("agents").description("Agent tasks run by `npm run agents`");
  const dir = resolveDataDir();
  async function run(action: (db: Db, orchestrator: Orchestrator) => unknown) {
    const db = openDatabase(dir);
    try {
      const orchestrator = new Orchestrator({ db, dataDir: dir, repoRoot: approvedRepo(getAgentsConfig(db)), adapters: {}, queue: new JobQueue(db) });
      console.log(JSON.stringify(await action(db, orchestrator), null, 2));
    } finally {
      db.$client.close();
    }
  }
  const specFrom = (o: { goal: string; accept?: string[]; file?: string[]; notes?: string; base?: string }) =>
    taskSpec.parse({ goal: o.goal, acceptance: o.accept ?? [], files: o.file ?? [], notes: o.notes ?? "", ...(o.base && { baseRef: o.base }) });

  group.command("create").description("Create a task (not started until dispatched)")
    .requiredOption("--title <text>").requiredOption("--goal <text>").option("--kind <kind>", "implement|review|research|summarize|video", "implement")
    .option("--accept <criterion>", "Acceptance criterion (repeatable)", collect).option("--file <path>", "Starting file (repeatable)", collect)
    .option("--depends-on <id>", "Prerequisite task (repeatable)", collect)
    .option("--agent <id>").option("--model <id>").option("--effort <level>")
    .option("--notes <text>").option("--base <ref>", "Git ref to start from").option("--complexity <level>", "low|medium|high", "medium").option("--dispatch")
    .action((o) => run((db, orch) => {
      const task = createTask(db, { title: o.title, kind: taskKind.parse(o.kind) as TaskKind, complexity: o.complexity, spec: specFrom(o), dependsOn: o.dependsOn,
        agent: o.agent, model: o.model, effort: o.effort }, "cli");
      return { task: summarizeTask(db, task), ...(o.dispatch && orch.dispatchTask(task.id)) };
    }));
  group.command("pair").description("Create an implementation task and an independent review that waits for it")
    .requiredOption("--title <text>").requiredOption("--goal <text>").option("--accept <criterion>", "Repeatable", collect).option("--file <path>", "Repeatable", collect)
    .option("--base <ref>").option("--complexity <level>", "low|medium|high", "medium").option("--dispatch")
    .action((o) => run((db, orch) => {
      const { implement, review } = createReviewedChange(db, { title: o.title, spec: specFrom(o), complexity: o.complexity }, "cli");
      if (o.dispatch) { orch.dispatchTask(implement.id); orch.dispatchTask(review.id); }
      return { implement: implement.id, review: review.id, dispatched: !!o.dispatch };
    }));
  group.command("handoff-schema").description("Print the JSON Schema for the video report handoff field")
    .action(() => console.log(JSON.stringify(z.toJSONSchema(handoffSchema, { io: "input" }), null, 2)));
  group.command("preview-handoff <artifact>").description("Validate and display the exact script, scenes and digest for local review")
    .action((artifact: string) => run((db) => previewHandoff(db, dir, artifact)));
  group.command("import-handoff <artifact>").description("Import a reviewed handoff as a new draft project")
    .requiredOption("--approve <sha256>", "Full digest from preview-handoff")
    .action((artifact: string, options: { approve: string }) => run((db) => importHandoff(db, dir, artifact, options.approve)));
  group.command("dispatch <id>").action((id: string) => run((_db, orch) => orch.dispatchTask(id)));
  group.command("baseline <id> <commit>").description("Confirm a verified merged baseline for a dependent task")
    .action((id: string, commit: string) => run((db) => approveMergedBaseline(db, approvedRepo(getAgentsConfig(db)), id, commit)));
  group.command("cancel <id>").action((id: string) => run((_db, orch) => ({ cancelled: orch.cancelTask(id) })));
  group.command("list").option("--limit <n>", "", "30").action(({ limit }) => run((db) => listTasks(db, { limit: Number(limit) }).map((t) => summarizeTask(db, t))));
  group.command("show <id>").action((id: string) => run((db) => {
    const task = getTask(db, id);
    if (!task) throw new Error("Unknown task.");
    return { ...summarizeTask(db, task), result: task.result, branch: task.branch, worktree: task.worktreePath,
      messages: db.select().from(agentMessages).where(eq(agentMessages.taskId, id)).orderBy(desc(agentMessages.id)).limit(30).all().reverse().map((m) => `${m.actor}: ${m.type} ${m.body}`),
      approvals: db.select().from(agentApprovals).where(eq(agentApprovals.taskId, id)).all().map((a) => `${a.action}: ${a.status}`) };
  }));
  group.command("verify <id> <commit>").description("Owner approval to verify a reviewed Codex commit in an isolated local worktree")
    .option("--image <id>", "Trusted local verifier image ID (sha256:...)")
    .action((id: string, commit: string, { image }: { image?: string }) => run((db) =>
      verifyTask(db, approvedRepo(getAgentsConfig(db)), id, commit, image)));
  group.command("usage").description("Measured and estimated usage by agent").action(() => run((db) => usageReport(db)));
  group.command("config").description("Show routing, models, limits and switches").action(() => run((db) => getAgentsConfig(db)));
  group.command("model <agent> [model]").description("Set the model an agent uses (empty = the tool's own default); also --enable/--disable")
    .option("--enable").option("--disable").option("--effort <level>", "reasoning effort (Codex): minimal, low, medium, high, xhigh")
    .action((agent: string, model: string | undefined, o: { enable?: boolean; disable?: boolean; effort?: string }) => run((db) => {
      const id = agentId.parse(agent);
      const config = getAgentsConfig(db);
      const entry = config.agents[id];
      if (!entry) throw new Error(`No settings for ${id}.`);
      if (o.effort !== undefined && !(REASONING_EFFORTS as readonly string[]).includes(o.effort)) throw new Error(`Effort must be one of ${REASONING_EFFORTS.join(", ")}.`);
      const next = { ...entry, ...(o.effort && { options: { ...entry.options, reasoningEffort: o.effort } }), ...(model !== undefined && { model }), ...(o.enable && { enabled: true }), ...(o.disable && { enabled: false }) };
      return setAgentsConfig(db, { agents: { ...config.agents, [id]: next } }).agents[id];
    }));
  group.command("prefer <kind> <agents...>").description("Set routing for a kind, e.g. `prefer implement codex-cli`. Claude runs only as the primary route or an explicit override.")
    .option("--complexity <level>").option("--model <id>", "Model for the first agent").option("--effort <level>", "Effort for the first agent")
    .action((kind: string, agents: string[], options: { complexity?: string; model?: string; effort?: string }) => run((db) => {
      const k = taskKind.parse(kind);
      const config = getAgentsConfig(db);
      const level = options.complexity === undefined ? undefined : complexity.parse(options.complexity);
      const effort = options.effort === undefined ? undefined : reasoningEffort.parse(options.effort);
      const rule = { kind: k, complexity: level, prefer: agents.map((a, i) => ({
        agent: agentId.parse(a), ...(i === 0 && { model: options.model, effort }),
      })) };
      const routing = [...config.routing.filter((r) => r.kind !== k || r.complexity !== level), rule];
      return setAgentsConfig(db, { routing }).routing.filter((r) => r.kind === k);
    }));
  group.command("effort-cap <level>").description("Set the maximum Codex effort available to routes and task overrides")
    .action((level: string) => run((db) => setAgentsConfig(db, { maxCodexEffort: reasoningEffort.parse(level) }).maxCodexEffort));
  group.command("stop").description("Emergency stop: kill running agents, start nothing").action(() => run((_db, orch) => { orch.emergencyStop(); return { emergencyStop: true }; }));
  group.command("resume").description("Clear the emergency stop").action(() => run((_db, orch) => { orch.resume(); return { emergencyStop: false }; }));
}
