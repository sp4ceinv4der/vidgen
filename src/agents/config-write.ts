// The only way to change agent configuration. Imported by the studio, the CLI and the orchestrator, never by
// src/mcp (tests/agents-mcp.test.ts follows the import graph to make sure).
import type { Db } from "../db/client.ts";
import { settings } from "../db/schema.ts";
import { getAgentsConfig } from "./config.ts";
import { agentsConfig, type AgentsConfig } from "./protocol.ts";

export function setAgentsConfig(db: Db, changes: Partial<AgentsConfig>): AgentsConfig {
  const value = agentsConfig.parse({ ...getAgentsConfig(db), ...changes });
  db.insert(settings).values({ key: "agents", value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  return value;
}
