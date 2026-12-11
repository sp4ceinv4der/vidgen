// When the port is taken by an earlier run of this studio, stops that run so the new one can start.
// Anything else holding the port is left alone and named in the error.
import { spawnSync } from "node:child_process";

const OURS = /src[\\/]server[\\/]main\.ts/;

function listenerPid(port: number): number | undefined {
  if (process.platform === "win32") {
    const out = spawnSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf8" }).stdout ?? "";
    for (const line of out.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      if (parts[0] === "TCP" && parts[3] === "LISTENING" && parts[1]?.endsWith(`:${port}`)) return Number(parts[4]);
    }
    return undefined;
  }
  const out = spawnSync("lsof", ["-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" }).stdout ?? "";
  const pid = Number(out.split("\n")[0]);
  return Number.isInteger(pid) && pid > 0 ? pid : undefined;
}

function commandOf(pid: number): string {
  if (process.platform === "win32") {
    return (
      spawnSync("powershell", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], {
        encoding: "utf8",
      }).stdout ?? ""
    );
  }
  return spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" }).stdout ?? "";
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** True when the port was held by an earlier studio and has been freed. */
export async function freePort(port: number): Promise<boolean> {
  const pid = listenerPid(port);
  if (!pid || pid === process.pid) return false;
  const command = commandOf(pid).trim();
  if (!OURS.test(command)) {
    throw new Error(`Port ${port} is used by another program (process ${pid}: ${command || "unknown"}). Stop it, or set DOCUMENTARY_PORT.`);
  }
  console.log(`The studio is already running (process ${pid}). Replacing it.`);
  process.kill(pid, "SIGTERM");
  for (let waited = 0; waited < 8000; waited += 250) {
    await sleep(250);
    if (listenerPid(port) !== pid) return true;
  }
  process.kill(pid, "SIGKILL");
  await sleep(500);
  return true;
}
