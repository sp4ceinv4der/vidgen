// Where the main subject of a piece of footage is, so an animation can keep off it or draw round it.
// The subject is found on this computer (the same model as the cut-outs) in two frames of the
// scene. An outline is offered only when there is one solid object that stays where it is.
import { mkdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { runTool } from "../ffmpeg.ts";
import { probe } from "../production/compose.ts";
import { framing } from "../render/clip.ts";
import type { Segmenter } from "./cutout.ts";

export const GRID = { w: 320, h: 180 };

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export interface Subject {
  /** The subject's edge, as points from 0 to 1 across the frame. Empty when there is none to draw. */
  outline: [number, number][];
  /** 1 where the subject (or anything salient) is, on a 320 by 180 grid. */
  mask: Uint8Array;
  /** One solid object that holds still: worth outlining. */
  single: boolean;
}

/** Pieces of a binary mask: their sizes and a label for each pixel. */
function pieces(mask: Uint8Array, w: number, h: number) {
  const label = new Int32Array(mask.length);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start]) continue;
    const id = sizes.length + 1;
    let size = 0;
    label[start] = id;
    stack.push(start);
    while (stack.length) {
      const at = stack.pop()!;
      size++;
      const x = at % w;
      for (const next of [x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1, at - w, at + w]) {
        if (next >= 0 && next < mask.length && mask[next] && !label[next]) {
          label[next] = id;
          stack.push(next);
        }
      }
    }
    sizes.push(size);
  }
  return { label, sizes };
}

/** The outer edge of the piece labelled `id`, walked clockwise (Moore neighbourhood), in pixels. */
function boundary(label: Int32Array, id: number, w: number, h: number): [number, number][] {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && label[y * w + x] === id;
  let sx = -1, sy = -1;
  for (let i = 0; i < label.length && sx < 0; i++) if (label[i] === id) { sx = i % w; sy = Math.floor(i / w); }
  const around = [[-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1]] as const;
  const path: [number, number][] = [[sx, sy]];
  let [x, y] = [sx, sy];
  let from = 0; // came from the west
  for (let guard = 0; guard < label.length; guard++) {
    let found = false;
    for (let k = 1; k <= 8; k++) {
      const d = (from + k) % 8;
      const nx = x + around[d]![0], ny = y + around[d]![1];
      if (inside(nx, ny)) {
        from = (d + 4 + 1) % 8; // start the next search just past where we came from
        x = nx; y = ny;
        found = true;
        break;
      }
    }
    if (!found) break;
    if (x === sx && y === sy && path.length > 2) break;
    path.push([x, y]);
  }
  return path;
}

/** Douglas-Peucker. */
function simplify(points: [number, number][], tolerance: number): [number, number][] {
  if (points.length < 3) return points;
  const [a, b] = [points[0]!, points.at(-1)!];
  let far = 0, at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const d = Math.abs((b[1] - a[1]) * px - (b[0] - a[0]) * py + b[0] * a[1] - b[1] * a[0]) / length;
    if (d > far) { far = d; at = i; }
  }
  if (far <= tolerance) return [a, b];
  return [...simplify(points.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(points.slice(at), tolerance)];
}

/** Rounds the corners of a closed outline, twice. */
function smooth(points: [number, number][]): [number, number][] {
  let out = points;
  for (let round = 0; round < 2; round++) {
    const next: [number, number][] = [];
    for (let i = 0; i < out.length; i++) {
      const [ax, ay] = out[i]!, [bx, by] = out[(i + 1) % out.length]!;
      next.push([0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by], [0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by]);
    }
    out = next;
  }
  return out;
}

async function maskAt(segment: Segmenter, file: string, at: number, filter: string, signal?: AbortSignal) {
  const dir = path.join(os.tmpdir(), `documentary-subject-${process.pid}`);
  await mkdir(dir, { recursive: true });
  const still = path.join(dir, `${Date.now()}-${Math.round(at * 1000)}.png`);
  try {
    await runTool("ffmpeg", ["-y", "-v", "error", "-ss", at.toFixed(2), "-i", file, "-vf", filter, "-frames:v", "1", "-update", "1", still], signal);
    const frame = await readFile(still);
    const { mask, width, height } = await segment(frame);
    const small = await sharp(Buffer.from(mask), { raw: { width, height, channels: 1 } })
      .resize(GRID.w, GRID.h, { fit: "fill" })
      .toColourspace("b-w")
      .raw()
      .toBuffer();
    return Uint8Array.from(small, (v) => (v > 128 ? 1 : 0));
  } finally {
    await rm(still, { force: true });
  }
}

/**
 * Finds the subject of `seconds` of footage starting at `start`. Footage that does not fill the
 * frame (it is mounted on a print border) has no outline, since the drawing would not line up.
 */
export async function findSubject(
  segment: Segmenter,
  file: string,
  start: number,
  seconds: number,
  focus: { x: number; y: number } = { x: 0.5, y: 0.5 },
  signal?: AbortSignal,
): Promise<Subject | undefined> {
  const found = await probe(file);
  const picture = found.streams.find((s) => s.codec_type === "video");
  if (!picture?.width || !picture.height) return undefined;
  const shape = picture.width / picture.height;
  const fills = shape >= 1.6 && shape <= 2;
  const filter = fills
    ? `${framing({ width: picture.width, height: picture.height }, 960, 540, focus)},setsar=1`
    : "scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2";
  const available = Math.max(0.5, Number(found.format.duration) - start);
  const length = Math.min(seconds, available);
  const [first, last] = await Promise.all([
    maskAt(segment, file, start + length * 0.12, filter, signal),
    maskAt(segment, file, start + length * 0.85, filter, signal),
  ]);

  const { label, sizes } = pieces(first, GRID.w, GRID.h);
  const total = GRID.w * GRID.h;
  const order = sizes.map((size, i) => ({ size, id: i + 1 })).sort((a, b) => b.size - a.size);
  const main = order[0];
  const solid = !!main && main.size >= total * 0.04 && main.size <= total * 0.7 && (order[1]?.size ?? 0) <= main.size * 0.15;
  // The same piece later on: the two masks overlap, so the object is not moving about.
  let both = 0, either = 0;
  for (let i = 0; i < total; i++) {
    const a = main && label[i] === main.id ? 1 : 0;
    if (a && last[i]) both++;
    if (a || last[i]) either++;
  }
  const still = !!main && either > 0 && both / either >= 0.7;
  const single = fills && solid && still;
  // An outline is kept whenever a piece of reasonable size is found, so a kind chosen by hand can
  // use it even where the footage is not one steady object.
  const outline = main && main.size >= total * 0.003
    ? smooth(simplify(boundary(label, main!.id, GRID.w, GRID.h), 0.9)).map(([x, y]): [number, number] => [(x + 0.5) / GRID.w, (y + 0.5) / GRID.h])
    : [];
  const edge = outline.length >= 8 && drawable(outline) ? evenly(outline, 300) : [];
  return { outline: edge, mask: first, single: single && edge.length >= 8 };
}

/**
 * Finds the subject of a photograph: its edge and bounding box as shares of the picture. The
 * picture is squeezed to the segmenter's frame, which keeps every point in picture units.
 * Undefined when nothing solid of a sensible size is found.
 */
export async function findPhotoSubject(
  segment: Segmenter,
  file: string,
  signal?: AbortSignal,
): Promise<{ outline: [number, number][]; box: [number, number, number, number] } | undefined> {
  const frame = await sharp(file).rotate().resize(960, 540, { fit: "fill" }).png().toBuffer();
  signal?.throwIfAborted();
  const { mask, width, height } = await segment(frame);
  const small = await sharp(Buffer.from(mask), { raw: { width, height, channels: 1 } })
    .resize(GRID.w, GRID.h, { fit: "fill" })
    .toColourspace("b-w")
    .raw()
    .toBuffer();
  // Thin necks and stray strands are opened away, so the edge follows one solid shape.
  const binary = open(Uint8Array.from(small, (v) => (v > 128 ? 1 : 0)), GRID.w, GRID.h);
  const { label, sizes } = pieces(binary, GRID.w, GRID.h);
  const total = GRID.w * GRID.h;
  const main = sizes.map((size, i) => ({ size, id: i + 1 })).sort((a, b) => b.size - a.size)[0];
  if (process.env.DEBUG_OUTLINE) console.log("main share", main && (main.size / total).toFixed(3));
  if (!main || main.size < total * 0.02 || main.size > total * 0.8) return undefined;
  const outline = smooth(simplify(boundary(label, main.id, GRID.w, GRID.h), 0.9)).map(([x, y]): [number, number] => [(x + 0.5) / GRID.w, (y + 0.5) / GRID.h]);
  if (outline.length < 8 || !drawable(outline)) return undefined;
  const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
  return { outline: evenly(outline, 300), box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
}

/** At most `max` points spread over the whole closed loop (cutting it short would leave a stray closing line). */
function evenly(points: [number, number][], max: number): [number, number][] {
  if (points.length <= max) return points;
  return Array.from({ length: max }, (_, i) => points[Math.floor((i * points.length) / max)]!);
}

/** Erodes then dilates a mask by one pixel. */
function open(mask: Uint8Array, w: number, h: number): Uint8Array {
  const pass = (input: Uint8Array, grow: boolean) => {
    const out = new Uint8Array(input.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let any = 0, all = 1;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const v = input[(y + dy) * w + (x + dx)] ?? 0;
            const inside = x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h;
            if (inside && v) any = 1;
            else all = 0;
          }
        }
        out[y * w + x] = grow ? any : all;
      }
    }
    return out;
  };
  return pass(pass(mask, false), true);
}

/**
 * Whether an edge is worth drawing: one solid shape that does not run along the picture's border,
 * does not cross itself and is not a tangle. Anything else is drawn as a loose loop or not at all.
 */
export function drawable(outline: [number, number][]): boolean {
  const n = outline.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = outline[i]!, [bx, by] = outline[(i + 1) % n]!;
    area += ax * by - bx * ay;
  }
  area = Math.abs(area) / 2;
  const hull = convexHull(outline);
  let hullArea = 0;
  for (let i = 0; i < hull.length; i++) {
    const [ax, ay] = hull[i]!, [bx, by] = hull[(i + 1) % hull.length]!;
    hullArea += ax * by - bx * ay;
  }
  hullArea = Math.abs(hullArea) / 2;
  if (process.env.DEBUG_OUTLINE) console.log("solidity", (area / hullArea).toFixed(2), "edge", outline.filter(([x, y]) => x < 0.015 || x > 0.985 || y < 0.015 || y > 0.985).length / n);
  if (hullArea === 0 || area / hullArea < 0.38) return false;
  const edge = outline.filter(([x, y]) => x < 0.015 || x > 0.985 || y < 0.015 || y > 0.985).length;
  if (edge / n > 0.12) return false;
  const orient = (a: number[], b: number[], c: number[]) => Math.sign((b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!));
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const [a, b, c, d] = [outline[i]!, outline[(i + 1) % n]!, outline[j]!, outline[(j + 1) % n]!];
      if (orient(a, b, c) !== orient(a, b, d) && orient(c, d, a) !== orient(c, d, b)) return false;
    }
  }
  return true;
}

function convexHull(points: [number, number][]): [number, number][] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0]! - o[0]!) * (b[1]! - o[1]!) - (a[1]! - o[1]!) * (b[0]! - o[0]!);
  const build = (list: [number, number][]) => {
    const out: [number, number][] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2]!, out[out.length - 1]!, p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...build(sorted), ...build([...sorted].reverse())];
}

/** Rectangles, as shares of the frame, that each overlay occupies in each corner. */
const BOX = {
  callout: { w: 0.4, h: 0.2 },
  stat: { w: 0.4, h: 0.27 },
  trace: { w: 0.4, h: 0.2 },
  logo: { w: 0.31, h: 0.36 },
} as const;
const MARGIN = { x: 0.0625, y: 0.11 };

/** The corner where an overlay covers the least of the subject; ties go to `prefer`. */
export function emptiestCorner(subject: Subject | undefined, kind: keyof typeof BOX, prefer: Corner[]): Corner {
  const corners: Corner[] = ["bottom-left", "top-right", "top-left", "bottom-right"];
  if (!subject) return prefer[0] ?? corners[0]!;
  const { w, h } = BOX[kind];
  let best: Corner = prefer[0] ?? corners[0]!;
  let least = Infinity;
  for (const corner of [...prefer, ...corners.filter((c) => !prefer.includes(c))]) {
    const x0 = corner.endsWith("left") ? MARGIN.x : 1 - MARGIN.x - w;
    const y0 = corner.startsWith("top") ? MARGIN.y : 1 - MARGIN.y - h;
    let covered = 0;
    const [gx0, gx1, gy0, gy1] = [Math.floor(x0 * GRID.w), Math.ceil((x0 + w) * GRID.w), Math.floor(y0 * GRID.h), Math.ceil((y0 + h) * GRID.h)];
    for (let y = gy0; y < gy1; y++) for (let x = gx0; x < gx1; x++) covered += subject.mask[y * GRID.w + x] ?? 0;
    const share = covered / ((gx1 - gx0) * (gy1 - gy0));
    if (share < least - 0.02) { least = share; best = corner; }
  }
  return best;
}
