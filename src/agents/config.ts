import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { settings } from "../db/schema.ts";
import { agentsConfig, type AgentsConfig } from "./protocol.ts";

/**
 * Defaults are conservative: two workers, no paid adapters enabled, review by a different agent than the
 * author. Models are empty so each tool uses its own current default; set them in the studio.
 */
export const DEFAULT_AGENTS_CONFIG: AgentsConfig = {
  maxConcurrency: 2,
  maxRetries: 1,
  maxIterations: 2,
  allowPaidFallback: false,
  sameAgentReview: true,
  dispatchApprovalKinds: ["implement", "video"],
  repos: ["."],
  agents: {
    "claude-cli": { enabled: true, model: "", billing: "subscription", options: {} },
    "codex-cli": { enabled: true, model: "", billing: "subscription", options: {} },
    ollama: { enabled: false, model: "", billing: "local", options: {} },
    "anthropic-api": { enabled: false, model: "", billing: "per_token", options: {} },
    "openai-api": { enabled: false, model: "", billing: "per_token", options: {} },
    "gemini-api": { enabled: false, model: "", billing: "per_token", options: {} },
  },
  routing: [
    { kind: "implement", prefer: [{ agent: "claude-cli" }, { agent: "codex-cli" }] },
    { kind: "review", prefer: [{ agent: "codex-cli" }, { agent: "claude-cli" }] },
    { kind: "research", prefer: [{ agent: "claude-cli" }] },
    { kind: "summarize", prefer: [{ agent: "claude-cli" }] },
  ],
  remoteLimits: { maxOpen: 10, perHour: 30 },
  dailyPaidLimitUsd: 0,
  emergencyStop: false,
};

export function getAgentsConfig(db: Db): AgentsConfig {
  const row = db.select().from(settings).where(eq(settings.key, "agents")).get();
  const parsed = agentsConfig.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_AGENTS_CONFIG;
}
