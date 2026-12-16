import { studioLifecycle, untilStopped } from "../studio/lifecycle.ts";
import { createApp } from "../app.ts";
import { buildServer } from "./server.ts";
import { freePort } from "./takeover.ts";

const app = createApp();
const server = buildServer({ dataDir: app.dataDir, scripts: app.scripts, planning: app.planning });
const port = Number(process.env.DOCUMENTARY_PORT || 4310);

const managed = studioLifecycle();
const stop = new AbortController();
const signal = managed?.stop.signal ?? stop.signal;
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
  if (managed || (error as { code?: string }).code !== "EADDRINUSE" || !(await freePort(port))) throw error;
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
managed?.ready();
const work = app.serveWork(signal);
if (managed) {
  const closing = untilStopped(signal).then(() => server.close());
  try {
    await work;
  } finally {
    managed.stop.abort();
    await closing;
    app.close();
  }
} else {
  await work;
}
