// Scenes made of footage. The footage is cropped to the frame, fitted to the narration's length,
// muted, and given its credit. Everything else is drawn by the wrapped renderer.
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

export type Overlay = (text: { credit: string; label?: string }, width: number) => Promise<Buffer>;

const escape = (text: string) => text.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The credit and label as a transparent picture the size of the frame. */
export const drawOverlay: Overlay = async ({ credit, label }, width) => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: STAGE, deviceScaleFactor: width / STAGE.width });
    await page.route("**/*", (route) => route.abort());
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${fontFaces()}
      body{margin:0;font-family:Inter;color:#fff}
      div{position:absolute;background:rgba(15,21,30,0.72);padding:10px 18px;max-width:1100px}
      .credit{right:48px;bottom:40px;font-size:22px;font-weight:500}
      .label{left:48px;top:44px;font-size:28px;font-weight:700}</style>
      <div class="credit">${escape(credit)}</div>${label ? `<div class="label">${escape(label)}</div>` : ""}`);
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
    const available = Number((await probe(footage)).format.duration) - visual.start;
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
        `scale=${width}:${height}:force_original_aspect_ratio=increase:out_color_matrix=bt709:out_range=tv,` +
        `crop=${width}:${height}:(iw-${width})*${visual.focus.x}:(ih-${height})*${visual.focus.y},setsar=1,` +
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
