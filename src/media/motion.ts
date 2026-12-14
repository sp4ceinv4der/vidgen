// Lifts a moving subject out of stock footage, frame by frame, for cut-out animation: a person
// walking, a car driving, a protester shaking a sign. Every frame is cut with the same local model
// as still cut-outs (cutout.ts), the subject is held still in its cell (it walks on the spot; the
// template moves it across the screen), and the frames are packed into one sprite sheet. The
// stretch of footage used is cut where the subject looks most like it did at the start, so the
// sheet loops. Only frames where the whole subject is in the picture are used.
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { runTool } from "../ffmpeg.ts";
import type { Segmenter } from "./cutout.ts";

export interface MotionOptions {
  /** Where in the footage to start, in seconds. */
  start?: number;
  /** How much footage to look at, in seconds. */
  seconds?: number;
  /** Frames a second kept: cut-out animation runs at 12. */
  rate?: number;
  /** Height of one frame in the sheet, in pixels. */
  cellHeight?: number;
  /** The most frames kept: 96, eight seconds, so a walker crosses the screen before it repeats. */
  maxFrames?: number;
}

export interface MotionCut {
  /** The sprite sheet, a PNG: frames left to right, then top to bottom. */
  file: string;
  frames: number;
  columns: number;
  rate: number;
  /** Which way the subject travelled in the footage, if it did. */
  moving: "left" | "right" | "still";
  /** How fast it travelled, in its own heights a second: speed on screen that keeps its feet planted. */
  pace: number;
}

/** Frames per second unless asked otherwise: on twos, like the rest of the cut-out animation. */
const RATE = 12;
/** Space around the subject in each cell, so the white cut edge drawn later never touches the next. */
const PAD = 18;
const SOLID = 128;

interface Frame {
  rgb: Buffer;
  alpha: Uint8Array;
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Centre of the subject's mass, across. */
  centre: number;
}

/**
 * Cuts the subject out of each frame. Keeps the largest shape and any others at least a fifth its
 * size (a sign held apart from the hands, a second cyclist); drops specks and passers-by.
 */
export function keepSubject(mask: Uint8Array, width: number, height: number): Omit<Frame, "rgb"> | undefined {
  const label = new Int32Array(mask.length).fill(-1);
  const sizes: number[] = [];
  const boxes: [number, number, number, number][] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (label[start] !== -1 || mask[start]! <= SOLID) continue;
    const id = sizes.length;
    let size = 0;
    const box: [number, number, number, number] = [width, height, 0, 0];
    label[start] = id;
    stack.push(start);
    while (stack.length) {
      const at = stack.pop()!;
      size++;
      const x = at % width;
      const y = (at - x) / width;
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x;
      if (y > box[3]) box[3] = y;
      for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
        if (next >= 0 && next < mask.length && label[next] === -1 && mask[next]! > SOLID) {
          label[next] = id;
          stack.push(next);
        }
      }
    }
    sizes.push(size);
    boxes.push(box);
  }
  if (!sizes.length) return undefined;
  const largest = Math.max(...sizes);
  const kept = sizes.map((size) => size >= largest * 0.2);
  // Soft edge pixels belong to the subject only near a kept shape.
  const near = 6;
  const keptBoxes = boxes.filter((_, i) => kept[i]).map(([l, t, r, b]) => [l - near, t - near, r + near, b + near]);
  const alpha = new Uint8Array(mask.length);
  let left = width;
  let right = 0;
  let top = height;
  let bottom = 0;
  let mass = 0;
  let across = 0;
  for (let i = 0; i < mask.length; i++) {
    const value = mask[i]!;
    if (value === 0) continue;
    const x = i % width;
    const y = (i - x) / width;
    if (value > SOLID) {
      if (!kept[label[i]!]) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      mass++;
      across += x;
    } else if (!keptBoxes.some(([l, t, r, b]) => x >= l! && x <= r! && y >= t! && y <= b!)) {
      continue;
    }
    alpha[i] = value;
  }
  return { alpha, left, right, top, bottom, centre: across / mass };
}

/** Whether the whole subject is in the picture: clear of the top and the sides, and a fair size. */
export function wholeInFrame(frame: Omit<Frame, "rgb">, width: number, height: number): boolean {
  const margin = 2;
  const tall = frame.bottom - frame.top + 1;
  return (
    frame.left > margin &&
    frame.right < width - 1 - margin &&
    frame.top > margin &&
    tall >= height * 0.2 &&
    (frame.right - frame.left + 1) * tall <= width * height * 0.7
  );
}

/** The longest run of consecutive good frames: [first, end). */
export function longestRun(good: boolean[]): [number, number] {
  let best: [number, number] = [0, 0];
  let start = 0;
  for (let i = 0; i <= good.length; i++) {
    if (i < good.length && good[i]) continue;
    if (i - start > best[1] - best[0]) best = [start, i];
    start = i + 1;
  }
  return best;
}

/** Moving average, so the subject sits still in its cell without the arms' swing pulling it about. */
function smooth(values: number[], reach = 3): number[] {
  return values.map((_, i) => {
    const from = Math.max(0, i - reach);
    const to = Math.min(values.length, i + reach + 1);
    return values.slice(from, to).reduce((sum, v) => sum + v, 0) / (to - from);
  });
}

/**
 * Where to stop so the loop runs on unnoticed: the frame, from the second half on, whose outline
 * is nearest the first frame's. Returns how many frames to keep.
 */
export function loopLength(outlines: Uint8Array[], least: number): number {
  const first = outlines[0]!;
  let best = outlines.length;
  let bestDifference = Infinity;
  for (let k = Math.max(least, Math.ceil(outlines.length / 2)); k < outlines.length; k++) {
    let difference = 0;
    const other = outlines[k]!;
    for (let i = 0; i < first.length; i++) difference += Math.abs(first[i]! - other[i]!);
    if (difference < bestDifference) {
      bestDifference = difference;
      best = k;
    }
  }
  return best;
}

export async function cutMotion(
  segment: Segmenter,
  footage: string,
  output: string,
  options: MotionOptions = {},
  signal?: AbortSignal,
): Promise<MotionCut | undefined> {
  const rate = options.rate ?? RATE;
  const cellHeight = options.cellHeight ?? 480;
  const maxFrames = options.maxFrames ?? 96;
  await mkdir(path.dirname(output), { recursive: true });
  const work = await mkdtemp(path.join(path.dirname(output), "motion-"));
  try {
    await runTool(
      "ffmpeg",
      [
        "-y", "-v", "error", "-ss", String(options.start ?? 0), "-t", String(options.seconds ?? 6), "-i", footage,
        "-vf", `fps=${rate},scale=-2:720`, "-start_number", "0", path.join(work, "%04d.png"),
      ],
      signal,
    );
    const names = (await readdir(work)).filter((name) => name.endsWith(".png")).sort();
    const frames: (Frame | undefined)[] = [];
    let width = 0;
    let height = 0;
    for (const name of names) {
      signal?.throwIfAborted();
      const picture = await readFile(path.join(work, name));
      const cut = await segment(picture);
      width = cut.width;
      height = cut.height;
      const subject = keepSubject(cut.mask, width, height);
      if (!subject || !wholeInFrame(subject, width, height)) {
        frames.push(undefined);
        continue;
      }
      const rgb = await sharp(picture).removeAlpha().toColourspace("srgb").resize(width, height).raw().toBuffer();
      frames.push({ ...subject, rgb });
    }
    const [first, end] = longestRun(frames.map(Boolean));
    if (end - first < rate) return undefined;
    let run = frames.slice(first, Math.min(end, first + maxFrames)) as Frame[];

    // Hold the subject still: its feet on one line, its middle on one upright, and one size, so
    // someone walking away from the camera keeps their height and the loop does not jump.
    const centres = smooth(run.map((f) => f.centre));
    const feet = smooth(run.map((f) => f.bottom));
    const heights = smooth(run.map((f) => f.bottom - f.top + 1));
    const tallOf = (i: number) => heights[i]! * 1.03 + 2;
    const wide = Math.max(...run.map((f, i) => Math.max(centres[i]! - f.left, f.right - centres[i]!) / tallOf(i)));
    const inner = cellHeight - PAD * 2;
    const innerWidth = Math.max(1, Math.round(wide * 2 * inner) + 2);
    const cellWidth = innerWidth + PAD * 2;

    const cells: Buffer[] = [];
    const outlines: Uint8Array[] = [];
    for (const [i, frame] of run.entries()) {
      const rgba = Buffer.alloc(width * height * 4);
      for (let p = 0; p < width * height; p++) {
        rgba[p * 4] = frame.rgb[p * 3]!;
        rgba[p * 4 + 1] = frame.rgb[p * 3 + 1]!;
        rgba[p * 4 + 2] = frame.rgb[p * 3 + 2]!;
        rgba[p * 4 + 3] = frame.alpha[p]!;
      }
      // The window around the subject may run off the picture: widen it with nothing first.
      const tall = Math.max(2, Math.round(tallOf(i)));
      const across = Math.max(2, Math.round((tall * innerWidth) / inner));
      const left = Math.round(centres[i]! - across / 2);
      const top = Math.round(feet[i]! - tall + 1);
      const extend = { top: Math.max(0, -top), left: Math.max(0, -left), bottom: Math.max(0, top + tall - height), right: Math.max(0, left + across - width) };
      // Two steps: sharp crops before it extends within one pipeline, whatever the call order.
      const widened = await sharp(rgba, { raw: { width, height, channels: 4 } })
        .extend({ ...extend, background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .raw()
        .toBuffer({ resolveWithObject: true });
      const cell = await sharp(widened.data, { raw: { width: widened.info.width, height: widened.info.height, channels: 4 } })
        .extract({ left: left + extend.left, top: top + extend.top, width: across, height: tall })
        .resize(innerWidth, inner)
        .extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .raw()
        .toBuffer();
      cells.push(cell);
      outlines.push(
        await sharp(cell, { raw: { width: cellWidth, height: cellHeight, channels: 4 } }).extractChannel(3).resize(24, 32, { fit: "fill" }).raw().toBuffer(),
      );
    }
    const count = loopLength(outlines, rate);
    run = run.slice(0, count);

    const columns = Math.max(1, Math.min(count, Math.floor(4096 / cellWidth)));
    const rows = Math.ceil(count / columns);
    await sharp({ create: { width: columns * cellWidth, height: rows * cellHeight, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite(
        cells.slice(0, count).map((cell, i) => ({
          input: cell,
          raw: { width: cellWidth, height: cellHeight, channels: 4 as const },
          left: (i % columns) * cellWidth,
          top: Math.floor(i / columns) * cellHeight,
        })),
      )
      .png()
      .toFile(output);

    const drift = (run.at(-1)!.centre - run[0]!.centre) / Math.max(1, (run.length - 1) / rate);
    const moving = Math.abs(drift) < width * 0.02 ? "still" : drift > 0 ? "right" : "left";
    const tall = run.reduce((sum, f) => sum + f.bottom - f.top + 1, 0) / run.length;
    return { file: output, frames: count, columns, rate, moving, pace: moving === "still" ? 0 : Math.abs(drift) / tall };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Marks library entries that are moving cut-outs, and records how the sheet is laid out. */
export const MOTION_PREFIX = "Moving cut-out";

export function describeMotion(cut: MotionCut, source: string): string {
  return `${MOTION_PREFIX} (${cut.frames} frames, ${cut.columns} across, ${cut.rate} fps, ${cut.moving}): ${source}`;
}

/** The sheet layout recorded in a library description, if it is a moving cut-out. */
export function readMotion(description: string): Pick<MotionCut, "frames" | "columns" | "rate" | "moving"> | undefined {
  const found = /^Moving cut-out \((\d+) frames, (\d+) across, (\d+(?:\.\d+)?) fps, (left|right|still)\)/.exec(description);
  if (!found) return undefined;
  return { frames: Number(found[1]), columns: Number(found[2]), rate: Number(found[3]), moving: found[4] as MotionCut["moving"] };
}
