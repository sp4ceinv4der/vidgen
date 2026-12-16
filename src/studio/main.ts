import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT_DIR } from "../paths.ts";
import { controlPort, host, jsonRecord, occupied, openControl, runtime, services, type Service } from "./control.ts";
import { servicePort, type RunRecord } from "./service.ts";

const logPath = (service: Service) => path.join(runtime, service + ".log");
const recordPath = (service: Service) => path.join(runtime, service + ".json");
const stopPath = (id: string) => path.join(runtime, id + ".stop");

async function probe(port: number, route: string) {
  try {
    const response = await fetch(`http://${host}:${port}${route}`, {
      signal: AbortSignal.timeout(1000), redirect: "error",
    });
    if (route === "/status" && response.ok) return await response.json() as {
      id: string; ready: boolean; stopping: boolean;
    };
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

async function inspect(service: Service) {
  const record = jsonRecord<RunRecord>(recordPath(service));
  const port = controlPort(service);
  if (!await occupied(port)) return { health: "stopped", record };
  const result = await probe(port, "/status");
  if (typeof result !== "object" || !record || result.id !== record.id) {
    return { health: "unidentified listener", record: undefined };
  }
  if (result.stopping) return { health: "draining", record };
  if (!result.ready) return { health: "starting", record };
  const route = service === "studio" ? "/" : service === "tunnel" ? "/readyz" : "/healthz";
  const healthy = record.port === null || await probe(record.port, route) === true;
  return { health: healthy ? "ready" : "unhealthy", record };
}

async function waitFor(check: () => Promise<boolean>, timeout: number) {
  const deadline = Date.now() + timeout;
  do {
    if (await check()) return true;
    await sleep(150);
  } while (Date.now() < deadline);
  return false;
}

async function stop(service: Service) {
  const { health, record } = await inspect(service);
  if (health === "stopped") return;
  if (!record) throw new Error(`${service}: unidentified control listener`);
  if (!/^[a-f0-9-]{36}$/.test(record.id)) throw new Error(`${service}: invalid run record`);
  writeFileSync(stopPath(record.id), "", { mode: 0o600 });
  if (!await waitFor(async () => !await occupied(controlPort(service)), 30_000)) {
    throw new Error(`${service}: still draining. Check studio:status before retrying.`);
  }
  rmSync(stopPath(record.id), { force: true });
}

async function start(service: Service, launched: Service[]) {
  const state = await inspect(service);
  if (state.health === "ready") {
    if (state.record?.port !== servicePort(service)) throw new Error(`${service}: configured port changed; restart it`);
    return;
  }
  if (state.health !== "stopped") throw new Error(`${service}: ${state.health}`);
  const port = servicePort(service);
  if (port !== null && await occupied(port)) throw new Error(`${service}: port ${port} is occupied`);
  const id = randomUUID();
  const log = openSync(logPath(service), "a", 0o600);
  let exited = false;
  try {
    const child = spawn(process.execPath, [path.join(ROOT_DIR, "src", "studio", "child.ts"), service, id], {
      cwd: ROOT_DIR, detached: true, windowsHide: true, stdio: ["ignore", log, log],
    });
    child.once("error", () => { exited = true; });
    child.once("exit", () => { exited = true; });
    child.unref();
  } finally {
    closeSync(log);
  }
  function ready(state: Awaited<ReturnType<typeof inspect>>) {
    return state.record?.id === id && state.health === "ready";
  }
  await waitFor(async () => exited || ready(await inspect(service)), 90_000);
  if (!ready(await inspect(service))) {
    if (!exited) writeFileSync(stopPath(id), "", { mode: 0o600 });
    throw new Error(`${service}: startup failed or timed out. Log: ${logPath(service)}`);
  }
  launched.push(service);
}

async function main() {
  const [action, target, ...extra] = process.argv.slice(2);
  if (!["start", "stop", "restart", "status"].includes(action ?? "") || extra.length ||
      (target && !services.includes(target as Service))) {
    throw new Error("Usage: npm run studio:<start|stop|restart|status> -- [studio|agents|mcp|tunnel]");
  }
  const chosen = target as Service | undefined;
  if (action === "status") {
    for (const service of chosen ? [chosen] : services) {
      const { health, record } = await inspect(service);
      const live = health === "stopped" ? undefined : record;
      console.log(JSON.stringify({
        service, health, pid: live?.pid ?? null,
        uptimeSeconds: live ? Math.floor((Date.now() - live.startedAt) / 1000) : null,
        port: live?.port ?? servicePort(service), log: logPath(service),
      }));
    }
    return;
  }

  if (chosen === "tunnel" && action !== "stop" && !process.env.STUDIO_TUNNEL_ENTRY) {
    throw new Error("Set STUDIO_TUNNEL_ENTRY to enable the managed tunnel");
  }
  mkdirSync(runtime, { recursive: true, mode: 0o700 });
  const lock = await openControl(controlPort()).catch(() => {
    throw new Error("Studio lifecycle command already running or control port occupied");
  });
  const launched: Service[] = [];
  try {
    if (action === "stop" || action === "restart") {
      for (const service of chosen ? [chosen] : [...services].reverse()) await stop(service);
    }
    if (action === "start" || action === "restart") {
      const dependencies: Record<Service, Service[]> = {
        studio: [],
        agents: ["studio"],
        mcp: ["studio"],
        tunnel: ["studio", "mcp"],
      };
      const selected = chosen ? [...dependencies[chosen], chosen]
        : services.filter((service) => service !== "tunnel" || process.env.STUDIO_TUNNEL_ENTRY);
      for (const service of selected) await start(service, launched);
    }
  } catch (error) {
    for (const service of launched.reverse()) {
      await stop(service).catch(() => console.error(`${service}: rollback did not finish; check studio:status`));
    }
    throw error;
  } finally {
    lock.close();
  }
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error && !(error as NodeJS.ErrnoException).code ? error.message : "Studio lifecycle operation failed");
  process.exitCode = 1;
});
