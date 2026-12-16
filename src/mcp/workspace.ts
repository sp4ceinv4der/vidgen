// What the AI Workspace page shows: availability, tool switches, the connection and call log, and
// context exports (the same compact data the tools return, as one text to paste into a chat).
import { count, eq, max } from "drizzle-orm";
import { mcpCalls } from "../db/schema.ts";
import { getMcpSettings, MCP_HOST, MCP_PATH, MCP_PORT, readStatus, recentCalls, toolEnabled, tunnelHealthPort } from "./settings.ts";
import { TOOLS, toolByName, type ToolContext } from "./tools.ts";
import { isAction } from "./types.ts";

export const START_COMMAND = "npm run mcp";
/** The tunnel ID is never stored in the repository; the owner's shell already has it. */
export const tunnelCommand = (mcpPort = MCP_PORT) =>
  `tunnel-client run --mcp.server-url url=http://${MCP_HOST}:${mcpPort}${MCP_PATH} --control-plane.tunnel-id "$CONTROL_PLANE_TUNNEL_ID" --health.listen-addr ${MCP_HOST}:${tunnelHealthPort()}`;

export const EXPORTS = {
  overview: { title: "Project overview", tools: [["get_project_overview", {}]] },
  channel: { title: "Channel analytics", tools: [["get_channel_analytics", {}]] },
  costs: { title: "Production costs", tools: [["get_production_costs", {}]] },
  development: { title: "Development tasks and recent changes", tools: [["get_development_tasks", { status: "open" }], ["get_recent_changes", { commits: 8 }]] },
} as const;
export type ExportKind = keyof typeof EXPORTS;

export async function exportContext(ctx: ToolContext, kind: ExportKind, project?: string): Promise<string> {
  const spec = EXPORTS[kind];
  const parts = [`# Flibustier studio: ${spec.title}`, `Exported ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. Read-only snapshot from the same tools the MCP server offers.`];
  for (const [name, args] of spec.tools) {
    parts.push(`## ${name}`, "```json\n" + JSON.stringify(await toolByName.get(name)!.run(ctx, args), null, 1) + "\n```");
  }
  if (project) {
    for (const name of ["get_project_overview", "get_scene_timeline", "get_video_quality_report"]) {
      parts.push(`## ${name}`, "```json\n" + JSON.stringify(await toolByName.get(name)!.run(ctx, { project }), null, 1) + "\n```");
    }
  }
  return parts.join("\n\n") + "\n";
}

/** Whether a server answers on the MCP port now; the server's own heartbeat is not trusted alone. */
export async function probe(port: number, route = "/healthz"): Promise<boolean> {
  try {
    const response = await fetch(`http://${MCP_HOST}:${port}${route}`, { signal: AbortSignal.timeout(1_000) });
    return response.ok;
  } catch {
    return false;
  }
}

export async function workspaceState(ctx: ToolContext) {
  const config = getMcpSettings(ctx.db);
  const status = readStatus(ctx.db);
  const port = status?.port ?? MCP_PORT;
  const [reachable, tunnelAlive, tunnelReady] = await Promise.all([probe(port), probe(tunnelHealthPort()), probe(tunnelHealthPort(), "/readyz")]);
  const usage = new Map(ctx.db.select({ tool: mcpCalls.tool, n: count(), last: max(mcpCalls.at) }).from(mcpCalls).where(eq(mcpCalls.status, "ok")).groupBy(mcpCalls.tool).all().map((r) => [r.tool, r]));
  const total = ctx.db.select({ n: count(), last: max(mcpCalls.at), bytes: max(mcpCalls.bytes) }).from(mcpCalls).get();
  return {
    enabled: config.enabled,
    actionsEnabled: config.actionsEnabled,
    server: { reachable, url: `http://${MCP_HOST}:${port}${MCP_PATH}`, pid: reachable ? (status?.pid ?? null) : null, startedAt: reachable ? (status?.startedAt ?? null) : null },
    // The tunnel client is a separate program on a fixed health port; a call from the assistant is the real proof.
    tunnel: { port: tunnelHealthPort(), running: tunnelAlive, ready: tunnelReady },
    lastCallAt: total?.last ?? null,
    commands: { start: START_COMMAND, tunnel: tunnelCommand(port) },
    exports: Object.entries(EXPORTS).map(([id, spec]) => ({ id, title: spec.title })),
    tools: TOOLS.map((tool) => ({
      name: tool.name, title: tool.title, group: tool.group, description: tool.description, action: isAction(tool), destructive: tool.annotations?.destructiveHint ?? false, enabled: toolEnabled(config, tool.name, isAction(tool)),
      calls: usage.get(tool.name)?.n ?? 0, lastCallAt: usage.get(tool.name)?.last ?? null,
    })),
    calls: recentCalls(ctx.db, 50),
  };
}
