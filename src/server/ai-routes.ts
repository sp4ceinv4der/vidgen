import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { mcpCalls } from "../db/schema.ts";
import { TOOLS, type ToolContext } from "../mcp/tools.ts";
import { getMcpSettings, setMcpSettings } from "../mcp/settings.ts";
import { EXPORTS, exportContext, workspaceState, type ExportKind } from "../mcp/workspace.ts";
import { desc, eq } from "drizzle-orm";
import { agentApprovals, agentTasks } from "../db/schema.ts";
import { decideApproval } from "../agents/decide.ts";
import { getAgentsConfig } from "../agents/config.ts";
import { setAgentsConfig } from "../agents/config-write.ts";
import { orchestratorState } from "../agents/status.ts";
import { TaskError } from "../agents/store.ts";
import { API } from "./contract.ts";

const LOCAL = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Approvals change what agents may do, so they accept only requests from this machine's own pages. */
function ownerOnly(request: { headers: { host?: string; origin?: string } }) {
  const { host, origin } = request.headers;
  const ok = LOCAL.has((host ?? "").replace(/:\d+$/, "").toLowerCase()) && (!origin || (URL.canParse(origin) && LOCAL.has(new URL(origin).hostname)));
  if (!ok) throw Object.assign(new Error("Local access only"), { statusCode: 403 });
}

/** The AI Workspace page's API: switches, state, call log and context exports. Nothing here can call a tool for an assistant. */
export function aiRoutes(server: FastifyInstance, ctx: ToolContext): void {
  server.get(`${API}/ai`, async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return workspaceState(ctx);
  });

  const names = TOOLS.map((t) => t.name);
  server.put(`${API}/ai/settings`, async (request) => {
    const body = z.object({
      enabled: z.boolean().optional(),
      actionsEnabled: z.boolean().optional(),
      disabledTools: z.array(z.string()).refine((list) => list.every((n) => names.includes(n)), "Unknown tool").optional(),
    }).parse(request.body);
    return setMcpSettings(ctx.db, body);
  });
  server.put(`${API}/ai/tools/:name`, async (request) => {
    const { name } = request.params as { name: string };
    if (!names.includes(name)) throw Object.assign(new Error("Unknown tool"), { statusCode: 404 });
    const { enabled } = z.object({ enabled: z.boolean() }).parse(request.body);
    const off = new Set(getMcpSettings(ctx.db).disabledTools);
    if (enabled) off.delete(name);
    else off.add(name);
    return setMcpSettings(ctx.db, { disabledTools: [...off] });
  });
  server.delete(`${API}/ai/calls`, async () => {
    ctx.db.delete(mcpCalls).run();
    return { cleared: true };
  });
  server.get(`${API}/ai/export`, async (request, reply) => {
    const { kind, project } = z.object({ kind: z.enum(Object.keys(EXPORTS) as [ExportKind, ...ExportKind[]]), project: z.string().max(120).optional() }).parse(request.query);
    reply.header("Cache-Control", "no-store").type("text/markdown; charset=utf-8");
    return exportContext(ctx, kind, project);
  });

  // ---- Agent approvals: the ONLY way to grant one. These routes live in the studio (loopback, same origin),
  // never on the MCP server, so an external assistant cannot approve its own requests. ----
  server.get(`${API}/ai/agents/approvals`, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { status } = z.object({ status: z.enum(["pending", "granted", "denied"]).default("pending") }).parse(request.query);
    return ctx.db.select({ id: agentApprovals.id, taskId: agentApprovals.taskId, action: agentApprovals.action, status: agentApprovals.status, detail: agentApprovals.detail,
      requestedBy: agentApprovals.requestedBy, createdAt: agentApprovals.createdAt, title: agentTasks.title, branch: agentTasks.branch })
      .from(agentApprovals).innerJoin(agentTasks, eq(agentTasks.id, agentApprovals.taskId)).where(eq(agentApprovals.status, status)).orderBy(desc(agentApprovals.createdAt)).limit(100).all();
  });
  server.post(`${API}/ai/agents/approvals/:id`, async (request) => {
    ownerOnly(request);
    const { id } = request.params as { id: string };
    const body = z.object({ decision: z.enum(["granted", "denied"]), note: z.string().max(300).optional() }).parse(request.body);
    try { return decideApproval(ctx.db, id, body.decision, body.note); } catch (error) {
      if (error instanceof TaskError) throw Object.assign(error, { statusCode: 404 });
      throw error;
    }
  });
  server.get(`${API}/ai/agents/status`, async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return orchestratorState(ctx.db);
  });
  server.get(`${API}/ai/agents/config`, async () => getAgentsConfig(ctx.db));
  server.put(`${API}/ai/agents/emergency-stop`, async (request) => {
    ownerOnly(request);
    const { on } = z.object({ on: z.boolean() }).parse(request.body);
    return setAgentsConfig(ctx.db, { emergencyStop: on });
  });
}
