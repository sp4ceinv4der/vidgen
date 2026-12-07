import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium, type Browser } from "playwright";
import { ffmpegPath } from "../ffmpeg.ts";
import { resolveDataDir } from "../paths.ts";
import { buildPage, STAGE, templateFingerprint, type SceneRenderSpec } from "./page.ts";
import type { Visual } from "./templates.ts";

export interface SceneRenderer {
  fingerprint(visual: Visual): string;
  render(spec: SceneRenderSpec, destination: string, signal?: AbortSignal): Promise<void>;
}

export async function launchBrowser(): Promise<Browser> {
  try {
    return await chromium.launch();
  } catch (error) {
    throw new Error(
      `Chromium could not start. Run: npx playwright install chromium\n${error instanceof Error ? error.message : error}`,
    );
  }
}

/**
 * Seeks the page to each frame's time and screenshots it, piping frames to FFmpeg.
 * Output is frame-exact however slow the machine is.
 */
export class PlaywrightSceneRenderer implements SceneRenderer {
  private readonly dataDir: string;

  constructor(dataDir = resolveDataDir()) {
    this.dataDir = dataDir;
  }

  fingerprint(visual: Visual): string {
    return templateFingerprint(visual, this.dataDir);
  }

  async render(spec: SceneRenderSpec, destination: string, signal?: AbortSignal): Promise<void> {
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({ viewport: STAGE, deviceScaleFactor: spec.width / STAGE.width });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/*", (route) => route.abort());
      await page.setContent(buildPage(spec, this.dataDir));
      await page.evaluate("document.fonts.ready.then(() => window.ready())");
      if (errors.length) throw new Error(`Scene template failed: ${errors.join("; ")}`);

      const encoder = spawn(
        ffmpegPath("ffmpeg"),
        [
          "-y", "-v", "error",
          "-f", "image2pipe", "-framerate", String(spec.fps), "-c:v", "mjpeg", "-i", "pipe:0",
          "-vf", `scale=${spec.width}:${spec.height}:in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p`,
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "16",
          "-f", "mp4", destination,
        ],
        { stdio: ["pipe", "ignore", "pipe"] },
      );
      let log = "";
      encoder.stderr.on("data", (chunk) => (log += chunk));
      const closed = once(encoder, "close") as Promise<[number | null]>;
      closed.catch(() => {});
      // A failed encoder closes the pipe; the exit code below reports why.
      encoder.stdin.on("error", () => {});

      try {
        for (let frame = 0; frame < spec.frames; frame++) {
          signal?.throwIfAborted();
          await page.evaluate(`window.seek(${frame / spec.fps})`);
          const image = await page.screenshot({ type: "jpeg", quality: 94 });
          if (errors.length) throw new Error(`Scene template failed: ${errors.join("; ")}`);
          if (encoder.exitCode !== null) break;
          if (!encoder.stdin.write(image)) await Promise.race([once(encoder.stdin, "drain"), closed]);
        }
        encoder.stdin.end();
        const [code] = await closed;
        if (code !== 0) throw new Error(`FFmpeg failed while encoding the scene: ${log.trim()}`);
      } finally {
        if (encoder.exitCode === null) encoder.kill();
      }
    } finally {
      await browser.close();
    }
  }
}
