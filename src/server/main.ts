import { createApp } from "../app.ts";
import { buildServer } from "./server.ts";

const app = createApp();
const server = buildServer({ dataDir: app.dataDir, scripts: app.scripts, planning: app.planning });
const port = Number(process.env.DOCUMENTARY_PORT || 4310);

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    stop.abort();
    await server.close();
    app.close();
    process.exit();
  });
}

// Loopback only: the interface has no sign-in.
await server.listen({ host: "127.0.0.1", port });
console.log(`Documentary studio: http://localhost:${port}`);
console.log(`Data: ${app.dataDir}`);
await app.serveWork(stop.signal);
