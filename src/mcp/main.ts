import { studioLifecycle, untilStopped } from "../studio/lifecycle.ts";
// npm run mcp: the read-only MCP server for an AI assistant, on 127.0.0.1:8787/mcp.
import path from "node:path";
import { createApp } from "../app.ts";
import { ROOT_DIR } from "../paths.ts";
import { startMcpServer } from "./server.ts";
import { TOOLS } from "./tools.ts";
import { isAction } from "./types.ts";

const app = createApp();
const port = Number(process.env.MCP_PORT || 8787);
let mcp;
try {
  mcp = await startMcpServer({ db: app.llm.db, dataDir: app.dataDir, root: path.resolve(ROOT_DIR), planning: app.planning }, { port });
} catch (error) {
  console.error(`Could not start the MCP server on port ${port}: ${(error as Error).message}`);
  console.error("If a studio MCP server is already running, stop it first or set MCP_PORT.");
  app.close();
  process.exit(1);
}
console.log(`MCP server: ${mcp.url}  (${TOOLS.length} tools, ${TOOLS.filter(isAction).length} of them actions, loopback only)`);
console.log(`Data: ${app.dataDir}`);
console.log("Manage tools and see calls in the studio: AI Workspace. Stop with Ctrl+C.");

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, async () => {
    await mcp.close();
    app.close();
    process.exit();
  });
}


const managed = studioLifecycle();
if (managed) {
  managed.ready();
  await untilStopped(managed.stop.signal);
  await mcp.close();
  app.close();
}
