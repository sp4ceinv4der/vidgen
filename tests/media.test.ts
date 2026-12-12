import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { runTool } from "../src/ffmpeg.ts";
import { addMedia, GENERATED_LABEL, mediaReference, resolveMedia, type MediaInfo } from "../src/media/library.ts";
import { toAbsolute } from "../src/paths.ts";
import { countFrames } from "../src/production/compose.ts";
import { productionResult, startProduction } from "../src/production/pipeline.ts";
import { scriptSchema } from "../src/production/script.ts";
import { ClipRenderer } from "../src/render/clip.ts";
import { PlaywrightSceneRenderer } from "../src/render/renderer.ts";
import { destroy, OUTPUT, testApp, testScript } from "./helpers.ts";

const STOCK: MediaInfo = {
  origin: "stock",
  licence: "cc0",
  credit: "Test footage",
  sourceUrl: "https://example.com/clip",
  description: "A red field",
};

describe("media in scenes", () => {
  let context: ReturnType<typeof testApp>;
  let folder: string;

  beforeEach(() => {
    context = testApp();
    folder = mkdtempSync(path.join(tmpdir(), "media files "));
  });
  afterEach(() => {
    destroy(context);
    rmSync(folder, { recursive: true, force: true });
  });

  /** Footage with a sound track and a shape unlike the output's. */
  async function footage(seconds: number, name = "red.mp4"): Promise<string> {
    const file = path.join(folder, name);
    await runTool("ffmpeg", [
      "-y", "-v", "error",
      "-f", "lavfi", "-i", `color=c=red:s=240x240:r=24:d=${seconds}`,
      "-f", "lavfi", "-i", `sine=d=${seconds}`,
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", file,
    ]);
    return file;
  }

  const withClip = (source: string) => {
    const script = testScript("footage");
    const clip = { id: "footage", title: "Footage", narration: ["Here is the place."], visual: { template: "clip", source } };
    return scriptSchema.parse({ ...script, scenes: [...script.scenes, clip] });
  };

  async function produce(script: ReturnType<typeof withClip>) {
    const job = startProduction(context.app.production, script, OUTPUT);
    await context.app.runProduction({ concurrency: 1 });
    return { job: context.app.queue.get(job.id)!, result: productionResult(context.app.production, job.id) };
  }

  test("accepts only media with a known licence, and stores a file once", async () => {
    const file = await footage(1);
    await assert.rejects(addMedia(context.app, file, { ...STOCK, licence: "cc-by-nc" as never }), /licence must be one of/);
    await assert.rejects(addMedia(context.app, file, { ...STOCK, sourceUrl: undefined }), /page they came from/);
    await assert.rejects(addMedia(context.app, file, { ...STOCK, credit: " " }), /credit is required/);

    const first = await addMedia(context.app, file, STOCK);
    const again = await addMedia(context.app, file, { ...STOCK, credit: "Someone else" });
    assert.equal(again.credit, "Test footage");
    assert.match(mediaReference(first), /^media\/[a-f0-9]{64}\.mp4$/);
  });

  test("a documentary with footage composes in sync with its timeline", async () => {
    const item = await addMedia(context.app, await footage(5), STOCK);
    const { result, job } = await produce(withClip(mediaReference(item)));
    assert.equal(job.status, "succeeded", job.lastError ?? "");
    const video = toAbsolute(context.dataDir, result!.relativePath);
    const { timeline, clips } = result!.config as { timeline: { totalFrames: number; scenes: { frames: number }[] }; clips: string[] };
    assert.equal(await countFrames(video), timeline.totalFrames);
    const clip = toAbsolute(context.dataDir, clips.at(-1)!);
    assert.equal(await countFrames(clip), timeline.scenes.at(-1)!.frames);
    // Square footage is shown whole, mounted on paper, and its own sound is dropped.
    const raw = path.join(folder, "pixel.rgb");
    const pixel = async (at: string) => {
      await runTool("ffmpeg", ["-y", "-v", "error", "-i", clip, "-vf", `crop=4:4${at}`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", raw]);
      return [...readFileSync(raw).subarray(0, 3)] as [number, number, number];
    };
    const [r, g, b] = await pixel("");
    assert.ok(r > 200 && g < 60 && b < 60, `expected red in the middle, got ${r},${g},${b}`);
    const edge = await pixel(":4:90");
    assert.ok(edge.every((channel) => channel > 190), `expected paper at the edge, got ${edge}`);
    const streams = await runTool("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", clip]);
    assert.equal(streams.trim(), "video");
  });

  test("footage far too short for its scene stops the production with advice", async () => {
    const item = await addMedia(context.app, await footage(0.5), STOCK);
    const { result, job } = await produce(withClip(mediaReference(item)));
    assert.equal(result, undefined);
    assert.match(job.lastError!, /Shorten the scene's narration/);
  });

  test("credit comes from the record, and unknown files are refused", async () => {
    const item = await addMedia(context.app, await footage(1), STOCK);
    const script = withClip(mediaReference(item));
    Object.assign(script.scenes.at(-1)!.visual, { credit: "Made up", label: "Authentic footage" });
    const visual = resolveMedia(context.app.db, context.dataDir, script).scenes.at(-1)!.visual;
    assert.equal(visual.template === "clip" && visual.credit, "Test footage");
    assert.equal(visual.template === "clip" && visual.label, undefined);
    assert.throws(() => startProduction(context.app.production, withClip(`media/${"0".repeat(64)}.mp4`), OUTPUT), /not in the media library/);
    assert.notEqual(GENERATED_LABEL, "");
  });

  test("footage cut short stops at its end, slowed rather than run on", async () => {
    // Red for two seconds, then blue: cut at 1.5s, nothing blue may show.
    const file = path.join(folder, "two.mp4");
    await runTool("ffmpeg", [
      "-y", "-v", "error",
      "-f", "lavfi", "-i", "color=c=red:s=320x180:r=24:d=2",
      "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=24:d=2",
      "-filter_complex", "[0][1]concat=n=2:v=1", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", file,
    ]);
    const item = await addMedia(context.app, file, STOCK);
    const renderer = new ClipRenderer(new PlaywrightSceneRenderer(context.dataDir), context.dataDir);
    const visual = scriptSchema.shape.scenes.element.shape.visual.parse({ template: "clip", source: mediaReference(item), credit: "Test footage", start: 0, end: 1.5 });
    const clip = path.join(folder, "cut.mp4");
    // 3s from 1.5s of footage: slowed to 2.5s, then held. Uncut, it would run into the blue.
    await renderer.render({ visual, cues: {}, frames: 30, fps: 10, width: 320, height: 180 }, clip);
    assert.equal(await countFrames(clip), 30);
    const raw = path.join(folder, "last.rgb");
    await runTool("ffmpeg", ["-y", "-v", "error", "-sseof", "-0.1", "-i", clip, "-vf", "crop=4:4", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", raw]);
    const [r, , b] = readFileSync(raw);
    assert.ok(r! > 150 && b! < 100, `the last frame is red, not blue (${r}, ${b})`);

    const backwards = { ...visual, start: 2, end: 1 } as typeof visual;
    await assert.rejects(renderer.render({ visual: backwards, cues: {}, frames: 5, fps: 10, width: 320, height: 180 }, clip), /end comes before its start/);
  });

  test("a library picture is drawn by the photo template", async () => {
    const file = path.join(folder, "picture.jpg");
    await runTool("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=640x480", "-frames:v", "1", file]);
    const item = await addMedia(context.app, file, STOCK);
    const image = { file: mediaReference(item), credit: "Test footage" };
    const renderer = new PlaywrightSceneRenderer(context.dataDir);
    const visual = scriptSchema.shape.scenes.element.shape.visual.parse({
      template: "photo",
      slides: [{ image, layout: "full", year: "1900", caption: "A caption" }],
    });
    assert.ok(renderer.fingerprint(visual));
    const clip = path.join(folder, "photo.mp4");
    await renderer.render({ visual, cues: {}, frames: 5, fps: 10, width: 320, height: 180 }, clip);
    assert.equal(await countFrames(clip), 5);
  });
});
