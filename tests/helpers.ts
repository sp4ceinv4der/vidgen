// Test doubles. They exist only here: the application has no stand-in for speech or rendering.
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "../src/app.ts";
import { runTool } from "../src/ffmpeg.ts";
import { scriptSchema, type Script } from "../src/production/script.ts";
import type { SceneRenderSpec } from "../src/render/page.ts";
import type { SceneRenderer } from "../src/render/renderer.ts";
import type { Speech, TtsEngine } from "../src/tts/types.ts";

export class ToneTts implements TtsEngine {
  readonly id = "test-tone";
  calls = 0;

  async synthesize(text: string): Promise<Speech> {
    this.calls++;
    const sampleRate = 8_000;
    const samples = new Float32Array(Math.round(sampleRate * 0.02 * text.length));
    for (let i = 0; i < samples.length; i++) samples[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / sampleRate);
    return { samples, sampleRate };
  }
}

export class ColourRenderer implements SceneRenderer {
  calls = 0;
  failure?: string;
  templateSource = "v1";

  fingerprint(): string {
    return this.templateSource;
  }

  /** FFmpeg picture source, different for every spec. */
  protected source(spec: SceneRenderSpec): string {
    const colour = createHash("sha256").update(JSON.stringify(spec)).digest("hex").slice(0, 6);
    return `color=c=0x${colour}:s=${spec.width}x${spec.height}:r=${spec.fps}`;
  }

  async render(spec: SceneRenderSpec, destination: string): Promise<void> {
    this.calls++;
    const source = this.source(spec);
    await runTool("ffmpeg", [
      "-y", "-v", "error", "-f", "lavfi", "-i", source, "-frames:v", String(spec.frames),
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-f", "mp4", destination,
    ]);
    if (this.failure) throw new Error(this.failure); // after writing, like a crash mid-render
  }
}

export const OUTPUT = { width: 320, height: 180, fps: 10 };

export function testScript(slug: string, values = [49, 97]): Script {
  return scriptSchema.parse({
    slug,
    title: slug,
    topic: "Testing",
    voice: { id: "af_heart" },
    sources: [{ title: "Test", url: "https://example.com", accessedOn: "2026-01-01" }],
    scenes: [
      {
        id: "opening",
        title: "Opening",
        narration: ["A short opening line."],
        visual: { template: "title", title: "Canals" },
      },
      {
        id: "chart",
        title: "Chart",
        narration: ["First there were few.", "Then there were many."],
        visual: {
          template: "bars",
          heading: "Ships",
          unit: "per day",
          bars: values.map((value, cue) => ({ label: `Bar ${cue}`, value, cue })),
        },
      },
    ],
  });
}

export function testApp(
  dataDir = mkdtempSync(path.join(tmpdir(), "documentary test ")),
  renderer: ColourRenderer = new ColourRenderer(),
) {
  const tts = new ToneTts();
  const app = createApp({ dataDir, pollMs: 0, tts, renderer, cutter: async () => undefined });
  return { app, tts, renderer, dataDir };
}

export function destroy(context: ReturnType<typeof testApp>): void {
  context.app.close();
  rmSync(context.dataDir, { recursive: true, force: true });
}
