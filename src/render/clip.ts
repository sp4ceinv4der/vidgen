// Scenes made of footage. The footage fills the frame, or is mounted in it when cropping would
// cut off too much; it is fitted to the narration's length and muted. Nothing is written over it, by
// the owner's choice: credits are listed in the video's description. Everything else is drawn by
// the wrapped renderer.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { ffmpegPath, runTool } from "../ffmpeg.ts";
import { NonRetryableError } from "../jobs/worker.ts";
import { probe } from "../production/compose.ts";
import { buildPage, imagePath, STAGE, type SceneRenderSpec } from "./page.ts";
import { launchBrowser, type SceneRenderer } from "./renderer.ts";
import type { Visual } from "./templates.ts";

/** Footage may be slowed to this speed, and its last frame held this long, to fill a scene. */
const SLOWEST = 0.8;
const LONGEST_HOLD_SECONDS = 2;
/** Footage cut short on purpose is one brief gesture: it may be slowed further rather than frozen. */
const SLOWEST_CUT = 0.6;

/** FFmpeg input options that take the footage from `start` to `end`, when it has one. */
const span = (visual: { start: number; end?: number }) => [
  "-ss", visual.start.toFixed(3),
  ...(visual.end !== undefined ? ["-t", (visual.end - visual.start).toFixed(3)] : []),
];

const even = (n: number) => Math.round(n / 2) * 2;

/** Gives back some of the edge lost when footage is enlarged. Brightness only, so no colour fringes. */
const crisp = (enlargement: number) => (enlargement > 1.05 ? ",unsharp=5:5:0.7:5:5:0" : "");

/** FFmpeg filters that bring a picture of any shape to the output size. */
export function framing(source: { width: number; height: number }, width: number, height: number, focus: { x: number; y: number }) {
  const shape = source.width / source.height;
  const colour = "out_color_matrix=bt709:out_range=tv";
  if (shape >= 1.6 && shape <= 2) {
    return (
      `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos:${colour},` +
      `crop=${width}:${height}:(iw-${width})*${focus.x}:(ih-${height})*${focus.y}` +
      crisp(Math.max(width / source.width, height / source.height))
    );
  }
  // The whole picture on a print's white border, on the design system's paper.
  const scale = Math.min((width * 0.82) / source.width, (height * 0.84) / source.height);
  const border = even(width / 107);
  const w = even(source.width * scale);
  const h = even(source.height * scale);
  return (
    `scale=${w}:${h}:flags=lanczos:${colour}${crisp(scale)},pad=${w + 2 * border}:${h + 2 * border}:${border}:${border}:color=0xfbf8f1,` +
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0xefe8da`
  );
}

export class ClipRenderer implements SceneRenderer {
  private readonly base: SceneRenderer;
  private readonly dataDir: string;

  constructor(base: SceneRenderer, dataDir: string) {
    this.base = base;
    this.dataDir = dataDir;
  }

  fingerprint(visual: Visual): string {
    if (visual.template !== "clip") return this.base.fingerprint(visual);
    // The footage itself is part of the parameters: its file name is its content hash.
    const hash = createHash("sha256").update(readFileSync(new URL(import.meta.url)));
    // An overlay is drawn by a web template, so its code is part of the clip too.
    if (visual.overlay) hash.update(this.base.fingerprint(visual.overlay as unknown as Visual));
    return hash.digest("hex");
  }

  async render(spec: SceneRenderSpec, destination: string, signal?: AbortSignal): Promise<void> {
    const { visual, frames, fps, width, height } = spec;
    if (visual.template !== "clip") return this.base.render(spec, destination, signal);
    if (!visual.credit) throw new NonRetryableError("Footage has no credit");

    const footage = imagePath(visual.source, this.dataDir);
    const needed = frames / fps;
    const found = await probe(footage);
    if (visual.end !== undefined && visual.end <= visual.start) {
      throw new NonRetryableError("The footage's end comes before its start");
    }
    const available = Math.min(Number(found.format.duration), visual.end ?? Infinity) - visual.start;
    const picture = found.streams.find((s) => s.codec_type === "video")!;
    const stretch = Math.min(Math.max(needed / available, 1), 1 / (visual.end !== undefined ? SLOWEST_CUT : SLOWEST));
    const hold = needed - available * stretch;
    if (!(available > 0) || (hold > LONGEST_HOLD_SECONDS && !visual.fill)) {
      throw new NonRetryableError(
        `The footage gives ${Math.max(0, available).toFixed(1)}s but the scene lasts ${needed.toFixed(1)}s. ` +
          "Shorten the scene's narration, split the scene, or use longer footage.",
      );
    }

    const filters = [
      `[0:v]setpts=(PTS-STARTPTS)*${stretch.toFixed(6)},fps=${fps},` +
        `${framing({ width: picture.width!, height: picture.height! }, width, height, visual.focus)},setsar=1,` +
        // One spare second, so rounding can never leave the clip a frame short.
        `tpad=stop_mode=clone:stop_duration=${(Math.max(0, hold) + 1).toFixed(3)},format=yuv420p[v]`,
    ];
    if (visual.overlay) {
      await this.withOverlay(spec, visual.overlay, footage, filters[0]!, destination, signal);
      return;
    }
    await runTool(
      "ffmpeg",
      [
        "-y", "-v", "error",
        ...span(visual), "-i", footage,
        "-filter_complex", filters.join(";"),
        "-map", "[v]", "-an", "-frames:v", String(frames), "-r", String(fps),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "16",
        "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
        "-f", "mp4", destination,
      ],
      signal,
      120_000 + needed * 30_000,
    );
  }

  /**
   * Footage with an animation on top. The animation is drawn by the browser on a transparent frame,
   * one PNG per frame, and joined to the footage in the same FFmpeg run, so nothing is encoded twice.
   */
  private async withOverlay(
    spec: SceneRenderSpec,
    overlay: NonNullable<Extract<SceneRenderSpec["visual"], { template: "clip" }>["overlay"]>,
    footage: string,
    chain: string,
    destination: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const { frames, fps, width, height } = spec;
    const visual = spec.visual as Extract<SceneRenderSpec["visual"], { template: "clip" }>;
    const graph = `${chain.replace(/\[v\]$/, "[base]")};[1:v]format=rgba[top];[base][top]overlay=format=auto:eof_action=pass,format=yuv420p[v]`;
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({ viewport: STAGE, deviceScaleFactor: width / STAGE.width });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/*", (route) => route.abort());
      await page.setContent(buildPage({ ...spec, visual: overlay as unknown as Visual }, this.dataDir));
      await page.evaluate("document.fonts.ready.then(() => window.ready())");
      if (errors.length) throw new NonRetryableError(`Overlay template failed: ${errors.join("; ")}`);

      const encoder = spawn(
        ffmpegPath("ffmpeg"),
        [
          "-y", "-v", "error",
          ...span(visual), "-i", footage,
          "-f", "image2pipe", "-framerate", String(fps), "-c:v", "png", "-i", "pipe:0",
          "-filter_complex", graph,
          "-map", "[v]", "-an", "-frames:v", String(frames), "-r", String(fps),
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "16",
          "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
          "-f", "mp4", destination,
        ],
        { stdio: ["pipe", "ignore", "pipe"] },
      );
      let log = "";
      encoder.stderr.on("data", (chunk) => (log += chunk));
      const closed = once(encoder, "close") as Promise<[number | null]>;
      closed.catch(() => {});
      encoder.stdin.on("error", () => {});
      try {
        for (let frame = 0; frame < frames; frame++) {
          signal?.throwIfAborted();
          await page.evaluate(`window.seek(${frame / fps})`);
          const image = await page.screenshot({ type: "png", omitBackground: true });
          if (errors.length) throw new NonRetryableError(`Overlay template failed: ${errors.join("; ")}`);
          if (encoder.exitCode !== null) break;
          if (!encoder.stdin.write(image)) await Promise.race([once(encoder.stdin, "drain"), closed]);
        }
        encoder.stdin.end();
        const [code] = await closed;
        if (code !== 0) throw new Error(`FFmpeg failed while adding the animation: ${log.trim()}`);
      } finally {
        if (encoder.exitCode === null) encoder.kill();
      }
    } finally {
      await browser.close();
    }
  }
}
