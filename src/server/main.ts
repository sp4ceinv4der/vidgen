import { createApp } from "../app.ts";
import { buildServer } from "./server.ts";
import { freePort } from "./takeover.ts";

const app = createApp();
const server = buildServer({ dataDir: app.dataDir, scripts: app.scripts, planning: app.planning });
const port = Number(process.env.DOCUMENTARY_PORT || 4310);

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, async () => {
    stop.abort();
    await server.close();
    app.close();
    process.exit();
  });
}

// Loopback only: the interface has no sign-in.
try {
  await server.listen({ host: "127.0.0.1", port });
} catch (error) {
  if ((error as { code?: string }).code !== "EADDRINUSE" || !(await freePort(port))) throw error;
  // The old run may still be closing its socket: try again for a few seconds.
  for (let attempt = 0; ; attempt++) {
    try {
      await server.listen({ host: "127.0.0.1", port });
      break;
    } catch (again) {
      if ((again as { code?: string }).code !== "EADDRINUSE" || attempt >= 20) throw again;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}
console.log(`Documentary studio: http://localhost:${port}`);
console.log(`Data: ${app.dataDir}`);
await app.serveWork(stop.signal);
