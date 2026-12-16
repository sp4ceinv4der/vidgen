import { desc, eq, lt } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { mcpCalls, settings } from "../db/schema.ts";

export const MCP_HOST = "127.0.0.1";
export const MCP_PORT = 8787;
export const MCP_PATH = "/mcp";
/** Where the tunnel client serves /healthz and /readyz; TUNNEL_HEALTH_PORT changes it. */
export const tunnelHealthPort = () => {
  const port = Number(process.env.TUNNEL_HEALTH_PORT);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : 8788;
};

const schema = z.object({ enabled: z.boolean(), disabledTools: z.array(z.string()), actionsEnabled: z.boolean().default(true) });
export type McpSettings = z.infer<typeof schema>;

// Every tool starts on; the owner can switch any of them off, or all action tools at once (actionsEnabled).
const DEFAULTS: McpSettings = { enabled: true, disabledTools: [], actionsEnabled: true };
const KEEP_CALLS = 2_000;

export function getMcpSettings(db: Db): McpSettings {
  const row = db.select().from(settings).where(eq(settings.key, "mcp")).get();
  const parsed = schema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULTS;
}

export function setMcpSettings(db: Db, changes: Partial<McpSettings>): McpSettings {
  const value = schema.parse({ ...getMcpSettings(db), ...changes });
  db.insert(settings).values({ key: "mcp", value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  return value;
}

export const toolEnabled = (config: McpSettings, tool: string, action = false) =>
  config.enabled && !config.disabledTools.includes(tool) && (!action || config.actionsEnabled);

/** Written by the running MCP server so the studio, a separate process, can show its state. */
export interface McpStatus {
  pid: number;
  startedAt: number;
  heartbeatAt: number;
  port: number;
}

export function writeStatus(db: Db, status: McpStatus): void {
  db.insert(settings).values({ key: "mcp-status", value: status }).onConflictDoUpdate({ target: settings.key, set: { value: status } }).run();
}

export function readStatus(db: Db): McpStatus | null {
  return (db.select().from(settings).where(eq(settings.key, "mcp-status")).get()?.value as McpStatus | undefined) ?? null;
}

/** Keys and tokens must not reach the log even if an assistant sends one as an argument. */
const SECRET = /(sk-[\w-]{12,}|AIza[\w-]{20,}|ya29\.[\w-]+|Bearer\s+[\w.~+/-]{12,}|gh[pousr]_\w{20,}|xox[abp]-[\w-]+|[\w-]{24,}\.[\w-]{6,}\.[\w-]{20,})/g;
export const redact = (text: string) => text.replace(SECRET, "[redacted]");

export function logCall(db: Db, call: { tool: string; status: "ok" | "error" | "disabled"; ms: number; bytes: number; args: unknown; error?: string }): void {
  const now = Date.now();
  db.insert(mcpCalls).values({
    at: now, tool: call.tool, status: call.status, ms: Math.round(call.ms), bytes: call.bytes,
    args: redact(JSON.stringify(call.args ?? {})).slice(0, 400), error: call.error ? redact(call.error).slice(0, 300) : null,
  }).run();
  // Cheap bound on the log: drop whatever is older than the newest KEEP_CALLS entries.
  const oldest = db.select({ id: mcpCalls.id }).from(mcpCalls).orderBy(desc(mcpCalls.id)).limit(1).offset(KEEP_CALLS).get();
  if (oldest) db.delete(mcpCalls).where(lt(mcpCalls.id, oldest.id)).run();
}

export function recentCalls(db: Db, limit = 100) {
  return db.select().from(mcpCalls).orderBy(desc(mcpCalls.id)).limit(limit).all();
}
