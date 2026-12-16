// Safeguards for long productions: disk, memory, parallelism and runaway renders.
import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync, rmSync, statSync } from "node:fs";
import { statfs } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NonRetryableError } from "../jobs/worker.ts";
import type { SceneRenderer } from "../render/renderer.ts";

const GB = 2 ** 30;
/** Generous size of encoded video, in bytes per pixel per frame (about 31 KB per 1080p frame). */
const BYTES_PER_PIXEL = 0.015;

const setting = (name: string, fallback: number) => {
  const value = Number(process.env[name] || fallback);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number`);
  return value;
};

export const estimateVideoBytes = (frames: number, width: number, height: number) =>
  Math.round(frames * width * height * BYTES_PER_PIXEL);

export async function freeDiskBytes(folder: string): Promise<number> {
  const { bavail, bsize } = await statfs(folder);
  return bavail * bsize;
}

/** Fails early, with an explanation, instead of part way through writing a file. */
export async function requireDiskSpace(folder: string, bytes = 0): Promise<void> {
  const reserve = setting("DOCUMENTARY_MIN_FREE_GB", 2) * GB;
  const free = await freeDiskBytes(folder);
  if (free < bytes + reserve) {
    throw new NonRetryableError(
      `Not enough disk space: ${(free / GB).toFixed(1)} GB free, about ${(bytes / GB).toFixed(1)} GB needed ` +
        `plus a ${(reserve / GB).toFixed(1)} GB reserve (DOCUMENTARY_MIN_FREE_GB). Free space and run again.`,
    );
  }
}

/** Each parallel render is a browser and an encoder, using roughly 4 threads and 1 GB. */
export function defaultConcurrency(): number {
  const configured = setting("DOCUMENTARY_CONCURRENCY", 0);
  if (configured >= 1) return Math.floor(configured);
  return Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 4), Math.floor(os.totalmem() / (5 * GB))));
}

/**
 * Whether there is room for an extra parallel step. macOS counts reclaimable memory as used,
 * so its "free" figure cannot be used for this.
 */
export function hasMemoryForAnotherStep(): boolean {
  if (process.platform === "darwin") return true;
  return os.freemem() >= setting("DOCUMENTARY_MIN_FREE_MEMORY_GB", 1) * GB;
}

export function watchResources(intervalMs = 2_000) {
  let peakRss = 0;
  let lowestFree = Number.POSITIVE_INFINITY;
  const sample = () => {
    peakRss = Math.max(peakRss, process.memoryUsage.rss());
    lowestFree = Math.min(lowestFree, os.freemem());
  };
  sample();
  const timer = setInterval(sample, intervalMs);
  timer.unref();
  return () => {
    clearInterval(timer);
    sample();
    return { peakNodeBytes: peakRss, lowestFreeBytes: lowestFree };
  };
}

/** Removes partial files left by processes that were killed. Recent ones may still be in use. */
export function removeStalePartials(folders: string[], olderThanMs = 60 * 60_000): void {
  for (const folder of folders) {
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      continue;
    }
    for (const name of names.filter((n) => n.endsWith(".part"))) {
      const file = path.join(folder, name);
      try {
        if (Date.now() - statSync(file).mtimeMs > olderThanMs) rmSync(file, { force: true });
      } catch {
        // Removed or finished by another process in the meantime.
      }
    }
  }
}

/**
 * Gives up on a render that takes far longer than it should, so one stuck page cannot hang a
 * production. A page that never returns keeps its browser until the process exits.
 */
/**
 * 10 minutes and 3 s a frame at 1080p. A frame costs more the more pixels it has, and a map redraws
 * its coastlines in every one, so larger sizes get proportionally longer. At 1440p a 14 s map or
 * card took over 31 minutes while four renders shared the machine, past even 5 s a frame.
 */
export const renderLimitMs = (frames: number, size: { width: number; height: number } = { width: 1920, height: 1080 }) =>
  600_000 + frames * 3_000 * Math.max(1, (3 * size.width * size.height) / (1920 * 1080));

/** A render in progress, for the production page. The scene is named "project/scene": scene names repeat between documentaries. */
export interface RenderActivity {
  sceneId: string;
  frames: number;
  startedAt: number;
  /** Size of the video written so far. */
  bytes: number;
  /** When the file last grew; a long silence means the page is stuck. */
  grewAt: number;
  /** Expected final size, from earlier renders at this size. */
  expectedBytes: number;
}

const activity = new Map<string, RenderActivity>();
const scene = new AsyncLocalStorage<string>();
/** Encoded bytes per pixel per frame of the animations rendered so far; 0.005 is measured at 1440p. */
let bytesPerPixel = 0.005;

/** Renders started inside `work` are shown under this scene. */
export const trackRender = <T>(sceneId: string, work: () => Promise<T>): Promise<T> => scene.run(sceneId, work);
export const activeRenders = (): RenderActivity[] => [...activity.values()];

/** Watches the growing video file. The renderer itself is untouched so cached animations stay valid. */
async function watched(sceneId: string, spec: { frames: number; width: number; height: number }, destination: string, work: () => Promise<void>) {
  const now = Date.now();
  const entry: RenderActivity = {
    sceneId, frames: spec.frames, startedAt: now, bytes: 0, grewAt: now,
    expectedBytes: spec.frames * spec.width * spec.height * bytesPerPixel,
  };
  const key = `${sceneId}:${destination}`;
  activity.set(key, entry);
  const poll = setInterval(() => {
    try {
      const size = statSync(destination).size;
      if (size > entry.bytes) Object.assign(entry, { bytes: size, grewAt: Date.now() });
    } catch {
      // Not created yet.
    }
  }, 2_000);
  try {
    await work();
    const size = statSync(destination).size;
    bytesPerPixel = 0.5 * bytesPerPixel + 0.5 * (size / (spec.frames * spec.width * spec.height));
  } finally {
    clearInterval(poll);
    activity.delete(key);
  }
}

export function withTimeLimit(renderer: SceneRenderer, limitMs: (frames: number, size: { width: number; height: number }) => number = renderLimitMs): SceneRenderer {
  // A fingerprint re-reads and hashes every picture in the scene, and the production loop asks for
  // all of them again and again; that kept the process too busy to serve the browser. Media files are
  // named after their content and template code only changes with a restart, so the answer is stable.
  const fingerprints = new Map<string, string>();
  return {
    fingerprint(visual) {
      const key = JSON.stringify(visual);
      let print = fingerprints.get(key);
      if (print === undefined) fingerprints.set(key, (print = renderer.fingerprint(visual)));
      return print;
    },
    async render(spec, destination, signal) {
      const limit = limitMs(spec.frames, spec);
      const timeout = new AbortController();
      let timer: NodeJS.Timeout | undefined;
      const expired = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const error = new Error(`Render timed out after ${Math.round(limit / 1000)}s (${spec.frames} frames)`);
          timeout.abort(error);
          reject(error);
        }, limit);
      });
      try {
        const both = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
        const run = () => Promise.race([renderer.render(spec, destination, both), expired]);
        const id = scene.getStore();
        await (id ? watched(id, spec, destination, run) : run());
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
