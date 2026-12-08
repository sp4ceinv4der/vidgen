// Scenes made of footage. The footage fills the frame, or is mounted in it when cropping would
// cut off too much; it is fitted to the narration's length, muted, and given its credit. Everything else is drawn by the wrapped renderer.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { runTool } from "../ffmpeg.ts";
import { NonRetryableError } from "../jobs/worker.ts";
import { probe } from "../production/compose.ts";
import { fontFaces, imagePath, STAGE, type SceneRenderSpec } from "./page.ts";
import { launchBrowser, type SceneRenderer } from "./renderer.ts";
import type { Visual } from "./templates.ts";

/** Footage may be slowed to this speed, and its last frame held this long, to fill a scene. */
const SLOWEST = 0.8;
const LONGEST_HOLD_SECONDS = 2;

const even = (n: number) => Math.round(n / 2) * 2;

/** FFmpeg filters that bring a picture of any shape to the output size. */
export function framing(source: { width: number; height: number }, width: number, height: number, focus: { x: number; y: number }) {
  const shape = source.width / source.height;
  const colour = "out_color_matrix=bt709:out_range=tv";
  if (shape >= 1.6 && shape <= 2) {
    return (
      `scale=${width}:${height}:force_original_aspect_ratio=increase:${colour},` +
      `crop=${width}:${height}:(iw-${width})*${focus.x}:(ih-${height})*${focus.y}`
    );
  }
  // The whole picture on a print's white border, on the design system's paper.
  const scale = Math.min((width * 0.82) / source.width, (height * 0.84) / source.height);
  const border = even(width / 107);
  const w = even(source.width * scale);
  const h = even(source.height * scale);
  return (
    `scale=${w}:${h}:${colour},pad=${w + 2 * border}:${h + 2 * border}:${border}:${border}:color=0xfbf8f1,` +
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0xefe8da`
  );
}

export type Overlay = (text: { credit: string; label?: string }, width: number) => Promise<Buffer>;

const escape = (text: string) => text.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The credit as a transparent picture the size of the frame. Generated footage (it has a `label`)
 * gets nothing on screen, by the owner's choice; the video's description discloses it.
 */
export const drawOverlay: Overlay = async ({ credit, label }, width) => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: STAGE, deviceScaleFactor: width / STAGE.width });
    await page.route("**/*", (route) => route.abort());
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${fontFaces()}
      body{margin:0;font-family:Inter;color:#fff}
      div{position:absolute;background:rgba(15,21,30,0.72);padding:10px 18px;max-width:1100px}
      .credit{right:48px;bottom:40px;font-size:22px;font-weight:500}</style>
      ${label ? "" : `<div class="credit">${escape(credit)}</div>`}`);
    await page.evaluate("document.fonts.ready");
    return await page.screenshot({ type: "png", omitBackground: true });
  } finally {
    await browser.close();
  }
};

export class ClipRenderer implements SceneRenderer {
  private readonly base: SceneRenderer;
  private readonly dataDir: string;
  private readonly overlay: Overlay;

  constructor(base: SceneRenderer, dataDir: string, overlay: Overlay = drawOverlay) {
    this.base = base;
    this.dataDir = dataDir;
    this.overlay = overlay;
  }

  fingerprint(visual: Visual): string {
    if (visual.template !== "clip") return this.base.fingerprint(visual);
    // The footage itself is part of the parameters: its file name is its content hash.
    return createHash("sha256").update(readFileSync(new URL(import.meta.url))).digest("hex");
  }

  async render(spec: SceneRenderSpec, destination: string, signal?: AbortSignal): Promise<void> {
    const { visual, frames, fps, width, height } = spec;
    if (visual.template !== "clip") return this.base.render(spec, destination, signal);
    if (!visual.credit) throw new NonRetryableError("Footage has no credit");

    const footage = imagePath(visual.source, this.dataDir);
    const needed = frames / fps;
    const found = await probe(footage);
    const available = Number(found.format.duration) - visual.start;
    const picture = found.streams.find((s) => s.codec_type === "video")!;
    const stretch = Math.min(Math.max(needed / available, 1), 1 / SLOWEST);
    const hold = needed - available * stretch;
    if (!(available > 0) || hold > LONGEST_HOLD_SECONDS) {
      throw new NonRetryableError(
        `The footage gives ${Math.max(0, available).toFixed(1)}s but the scene lasts ${needed.toFixed(1)}s. ` +
          "Shorten the scene's narration, split the scene, or use longer footage.",
      );
    }

    const overlayFile = `${destination}.overlay.part`;
    await writeFile(overlayFile, await this.overlay({ credit: visual.credit, label: visual.label }, width));
    const filters = [
      `[0:v]setpts=(PTS-STARTPTS)*${stretch.toFixed(6)},fps=${fps},` +
        `${framing({ width: picture.width!, height: picture.height! }, width, height, visual.focus)},setsar=1,` +
        // One spare second, so rounding can never leave the clip a frame short.
        `tpad=stop_mode=clone:stop_duration=${(Math.max(0, hold) + 1).toFixed(3)}[footage]`,
      `[1:v]scale=${width}:${height}[text]`,
      "[footage][text]overlay=0:0,format=yuv420p[v]",
    ];
    try {
      await runTool(
        "ffmpeg",
        [
          "-y", "-v", "error",
          "-ss", visual.start.toFixed(3), "-i", footage,
          "-f", "image2", "-c:v", "png", "-i", overlayFile,
          "-filter_complex", filters.join(";"),
          "-map", "[v]", "-an", "-frames:v", String(frames), "-r", String(fps),
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "16",
          "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
          "-f", "mp4", destination,
        ],
        signal,
        120_000 + needed * 30_000,
      );
    } finally {
      await rm(overlayFile, { force: true });
    }
  }
}
