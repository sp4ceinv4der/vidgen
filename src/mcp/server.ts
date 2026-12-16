// Streamable HTTP MCP server, stateless: every request gets its own server and transport, so the
// owner's switches in the AI Workspace apply to the very next call and nothing survives a restart.
import { createServer, type IncomingMessage, type Server } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { getMcpSettings, logCall, MCP_HOST, MCP_PATH, MCP_PORT, toolEnabled, writeStatus } from "./settings.ts";
import { TOOLS, ToolInputError, type ToolContext } from "./tools.ts";
import { isAction, READ_ONLY } from "./types.ts";

const LOCAL = new Set(["127.0.0.1", "localhost", "[::1]"]);
const MAX_BODY = 1_000_000;
/** Largest answer sent to the assistant; bigger ones are refused with advice to ask narrower. */
export const MAX_ANSWER_BYTES = 24_000;
const HEARTBEAT_MS = 5_000;

const hostname = (host: string | undefined) => (host ?? "").replace(/:\d+$/, "").toLowerCase();

function buildMcp(ctx: ToolContext, maxAnswerBytes: number): McpServer {
  const config = getMcpSettings(ctx.db);
  const mcp = new McpServer({ name: "flibustier-studio", version: "1.0.0" }, {
    instructions: "Access to the Flibustier documentary studio. Read tools: projects, scripts, scene plans, costs, quality findings, YouTube analytics, the repository, and agent task status. Start with get_project_overview, or get_agent_status for agent work. Action tools (create_task, dispatch_task, request_revision, cancel_task, request_approval) queue work for the studio's agent orchestrator; they cannot approve anything, merge, publish, deploy, run shell commands or use paid agents. The owner approves coding tasks and merges in the studio. Answers are compact and paged; ask narrower or use the cursor or offset.",
  });
  for (const tool of TOOLS) {
    const registered = mcp.registerTool(tool.name, {
      title: tool.title, description: tool.description, inputSchema: tool.input,
      annotations: tool.annotations ?? READ_ONLY,
    }, async (args: unknown) => {
      const started = performance.now();
      const done = (status: "ok" | "error", text: string, error?: string) => {
        logCall(ctx.db, { tool: tool.name, status, ms: performance.now() - started, bytes: Buffer.byteLength(text), args, error });
        return { content: [{ type: "text" as const, text }], ...(status === "error" && { isError: true }) };
      };
      try {
        const text = JSON.stringify(await tool.run(ctx, args));
        if (Buffer.byteLength(text) > maxAnswerBytes) {
          return done("error", "The answer is too large for the assistant's context. Ask for less: a smaller limit, one chapter or a single video.", "answer too large");
        }
        return done("ok", text);
      } catch (error) {
        // Only messages written for the assistant are shown; anything else stays in the log.
        const message = error instanceof ToolInputError ? error.message : "The studio could not answer this request.";
        return done("error", message, (error as Error).message);
      }
    });
    // Switched-off tools stay known to the server (so listing works with none on) but are hidden and refused.
    if (!toolEnabled(config, tool.name, isAction(tool))) registered.disable();
  }
  return mcp;
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw Object.assign(new Error("Request too large"), { status: 413 });
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Invalid JSON"), { status: 400 });
  }
}

/** A call to a tool the owner switched off is answered by the transport as unknown; record it. */
function logRefusals(ctx: ToolContext, body: unknown) {
  const config = getMcpSettings(ctx.db);
  for (const message of Array.isArray(body) ? body : [body]) {
    const { method, params } = (message ?? {}) as { method?: string; params?: { name?: unknown; arguments?: unknown } };
    if (method !== "tools/call" || typeof params?.name !== "string") continue;
    if (TOOLS.some((t) => t.name === params.name && !toolEnabled(config, t.name, isAction(t)))) {
      logCall(ctx.db, { tool: params.name, status: "disabled", ms: 0, bytes: 0, args: params.arguments, error: !config.enabled ? "MCP switched off in the AI Workspace" : isAction(TOOLS.find((t) => t.name === params.name)!) && !config.actionsEnabled ? "Action tools switched off in the AI Workspace" : "Tool switched off in the AI Workspace" });
    }
  }
}

export async function startMcpServer(ctx: ToolContext, options: { host?: string; port?: number; maxAnswerBytes?: number } = {}) {
  const host = options.host ?? MCP_HOST;
  if (!["127.0.0.1", "::1", "localhost"].includes(host)) throw new Error("The MCP server only listens on loopback.");
  const startedAt = Date.now();

  const server: Server = createServer(async (request, response) => {
    const reply = (status: number, body: unknown) => {
      if (response.headersSent) return response.end();
      response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
    };
    try {
      // Stops a web page elsewhere from using this server by pointing its domain at 127.0.0.1.
      const { origin } = request.headers;
      if (!LOCAL.has(hostname(request.headers.host))) return reply(403, { error: "Local access only" });
      if (origin && !(URL.canParse(origin) && LOCAL.has(new URL(origin).hostname))) return reply(403, { error: "Local access only" });
      const path = new URL(request.url ?? "/", "http://local").pathname;
      if (path === "/healthz") return reply(200, { ok: true, server: "flibustier-studio", enabled: getMcpSettings(ctx.db).enabled, tools: TOOLS.length });
      if (path !== MCP_PATH) return reply(404, { error: "Not found" });
      if (!["POST", "GET", "DELETE"].includes(request.method ?? "")) return reply(405, { error: "Method not allowed" });

      const body = request.method === "POST" ? await readBody(request) : undefined;
      if (body !== undefined) logRefusals(ctx, body);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      const mcp = buildMcp(ctx, options.maxAnswerBytes ?? MAX_ANSWER_BYTES);
      response.on("close", () => void Promise.allSettled([transport.close(), mcp.close()]));
      await mcp.connect(transport);
      await transport.handleRequest(request, response, body);
    } catch (error) {
      reply((error as { status?: number }).status ?? 500, { error: (error as { status?: number }).status ? (error as Error).message : "Internal error" });
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? MCP_PORT, host, resolve);
  });
  const port = (server.address() as { port: number }).port;
  // A busy or closed database must not stop the server; the heartbeat just skips a beat.
  const beat = (at = Date.now()) => {
    try {
      writeStatus(ctx.db, { pid: process.pid, startedAt, heartbeatAt: at, port });
    } catch { /* Try again at the next beat. */ }
  };
  beat();
  const timer = setInterval(() => beat(), HEARTBEAT_MS);
  timer.unref();
  return {
    port,
    url: `http://${host}:${port}${MCP_PATH}`,
    async close() {
      clearInterval(timer);
      // A stopped server must not read as running.
      beat(0);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
