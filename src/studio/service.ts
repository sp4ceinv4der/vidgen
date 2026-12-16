import { renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { manageLifecycle, studioLifecycle, untilStopped } from "./lifecycle.ts";
import { controlPort, openControl, runtime, type Service } from "./control.ts";

export interface RunRecord {
  id: string;
  pid: number;
  startedAt: number;
  port: number | null;
}

export async function runManaged(service: Service, id: string, port: number | null, run: () => Promise<void>,
  options: { directory: string; listen: (port: number, status: () => object) => Promise<{
    close: (callback: () => void) => void;
  }> } = { directory: runtime, listen: openControl }) {
  const record: RunRecord = { id, pid: process.pid, startedAt: Date.now(), port };
  let ready = false;
  const control = await options.listen(controlPort(service), () => ({
    id, ready, stopping: studioLifecycle()?.stop.signal.aborted ?? false,
  }));
  let dispose: (() => void) | undefined;
  try {
    const next = path.join(options.directory, id + ".json");
    writeFileSync(next, JSON.stringify(record), { mode: 0o600 });
    renameSync(next, path.join(options.directory, service + ".json"));
    dispose = manageLifecycle(path.join(options.directory, id + ".stop"), () => { ready = true; });
    if (!studioLifecycle()!.stop.signal.aborted) await run();
  } finally {
    await new Promise<void>((resolve) => control.close(() => resolve()));
    dispose?.();
  }
}

export function servicePort(service: Service): number | null {
  const value = {
    studio: process.env.DOCUMENTARY_PORT || "4310",
    mcp: process.env.MCP_PORT || "8787",
    tunnel: process.env.TUNNEL_HEALTH_PORT || "8788",
    agents: null,
  }[service];
  if (value === null) return null;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid port for ${service}`);
  return port;
}

// An explicitly configured Node entrypoint owns its subprocesses and implements cooperative stop.
export async function runTunnel(entry: string) {
  const tunnel = await import(pathToFileURL(path.resolve(entry)).href) as {
    start: (options: { signal: AbortSignal; port: number; mcpPort: number }) => Promise<() => Promise<void>>;
  };
  const { stop, ready } = studioLifecycle()!;
  const close = await tunnel.start({ signal: stop.signal, port: servicePort("tunnel")!, mcpPort: servicePort("mcp")! });
  ready();
  await untilStopped(stop.signal);
  await close();
}
