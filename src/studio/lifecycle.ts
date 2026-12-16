import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

let managed: { stop: AbortController; ready: () => void } | undefined;

export function manageLifecycle(stopFile: string, ready: () => void) {
  const stop = new AbortController();
  const check = () => {
    if (existsSync(stopFile)) stop.abort();
  };
  check();
  const timer = setInterval(check, 100);
  timer.unref();
  managed = { stop, ready };
  return () => {
    clearInterval(timer);
    managed = undefined;
  };
}

export function studioLifecycle() {
  return managed;
}

export async function untilStopped(signal: AbortSignal) {
  while (!signal.aborted) await sleep(200, undefined, { signal }).catch(() => {});
}
