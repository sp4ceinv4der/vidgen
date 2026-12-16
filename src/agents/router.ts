// Chooses an adapter and model for a task from configuration. Pure: availability and approvals are passed in.
// Rules it enforces: a subscription adapter is never silently swapped for a per-token one, a paid adapter
// needs the owner's approval for this task, and a review prefers an agent other than the implementer.
import type { AgentId, AgentsConfig, Billing, TaskKind } from "./protocol.ts";

export interface Candidate { agent: AgentId; model: string; billing: Billing }

export type RouteResult =
  | { ok: true; candidate: Candidate; note: string }
  | { ok: false; reason: string; needsApproval?: Candidate };

export interface RouteInput {
  config: AgentsConfig;
  task: { kind: TaskKind; complexity: "low" | "medium" | "high"; agent: string | null; model: string | null };
  /** Adapters that exist and passed their availability check. */
  available: Partial<Record<AgentId, boolean>>;
  /** For reviews: who wrote the change. */
  author?: { agent: string | null; model: string | null };
  paidApproved: boolean;
}

export function route({ config, task, available, author, paidApproved }: RouteInput): RouteResult {
  const settings = (agent: AgentId) => config.agents[agent];
  let list: { agent: AgentId; model?: string }[];
  if (task.agent) {
    list = [{ agent: task.agent as AgentId, model: task.model ?? undefined }];
  } else {
    const rules = config.routing.filter((r) => r.kind === task.kind && (r.complexity === undefined || r.complexity === task.complexity));
    // A rule written for this complexity beats a general one.
    rules.sort((a, b) => Number(b.complexity === task.complexity) - Number(a.complexity === task.complexity));
    list = rules.flatMap((r) => r.prefer);
  }
  const seen = new Set<string>();
  let candidates: Candidate[] = [];
  for (const entry of list) {
    const s = settings(entry.agent);
    if (!s?.enabled) continue;
    const model = entry.model ?? s.model;
    const key = `${entry.agent}/${model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ agent: entry.agent, model, billing: s.billing });
  }
  if (!candidates.length) return { ok: false, reason: `No enabled agent is configured for ${task.kind} tasks.` };

  let tier = (_c: Candidate) => 0;
  if (task.kind === "review" && author?.agent) {
    tier = (c: Candidate) => (c.agent !== author.agent ? 0 : c.model !== (author.model ?? "") ? 1 : 2);
    candidates = candidates.map((c, i) => ({ c, i })).sort((a, b) => tier(a.c) - tier(b.c) || a.i - b.i).map((x) => x.c);
    if (!config.sameAgentReview) candidates = candidates.filter((c) => tier(c) < 2);
    if (!candidates.length) return { ok: false, reason: "Independent review needs an agent or model other than the implementer's, and none is enabled." };
  }

  let blocked: Candidate | undefined;
  const skipped: string[] = [];
  for (const c of candidates) {
    if (!available[c.agent]) { skipped.push(`${c.agent} unavailable`); continue; }
    if (c.billing === "per_token" && !paidApproved) { blocked ??= c; continue; }
    const same = task.kind === "review" && !!author?.agent && tier(c) === 2;
    return { ok: true, candidate: c, note: same ? "Reviewed by the implementing agent in a fresh session that saw only the diff." : "" };
  }
  if (blocked) return { ok: false, reason: `${blocked.agent} bills per token and needs the owner's approval for this task.`, needsApproval: blocked };
  return { ok: false, reason: `No agent is available (${skipped.join(", ") || "none configured"}).` };
}
