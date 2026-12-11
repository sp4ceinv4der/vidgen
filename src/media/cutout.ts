// Lifts the subject out of a picture or a frame of footage, on this computer, with BiRefNet lite
// (MIT licence; downloaded on first use, about 210 MB). Only a clean cut is returned: maps,
// engravings and abstract graphics come apart, and are better shown whole.
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { runTool } from "../ffmpeg.ts";

/** A PNG of the subject on nothing, or undefined when there is no clean one. */
export type Cutter = (file: string, signal?: AbortSignal) => Promise<string | undefined>;

const MODEL = "onnx-community/BiRefNet_lite-ONNX";
const LONGEST_SIDE = 1100;
/** Width to height under which the templates stand a figure on the bottom edge. */
const STANDS_BELOW = 1.4;

/** Whether the mask is one clear subject: solid, with crisp edges and in few pieces. */
export function cleanSubject(mask: Uint8Array, width: number, height: number): boolean {
  let solid = 0;
  let soft = 0;
  for (const value of mask) {
    if (value > 200) solid++;
    else if (value > 40) soft++;
  }
  const share = solid / mask.length;
  if (share < 0.05 || share > 0.55 || soft > solid * 0.07) return false;

  // Where the frame sliced through the subject, the cut-out has a ruler-straight edge. Only a
  // figure that will stand on the bottom of the screen may have one, along its foot.
  const along = (length: number, at: (i: number) => number) => {
    let count = 0;
    for (let i = 0; i < length; i++) if (mask[at(i)]! > 200) count++;
    return count / length;
  };
  const sliced =
    along(width, (x) => x) > 0.04 || along(height, (y) => y * width) > 0.04 || along(height, (y) => y * width + width - 1) > 0.04;
  if (sliced) return false;
  if (along(width, (x) => (height - 1) * width + x) > 0.04) {
    let left = width;
    let right = 0;
    let top = height;
    mask.forEach((value, i) => {
      if (value <= 200) return;
      left = Math.min(left, i % width);
      right = Math.max(right, i % width);
      top = Math.min(top, Math.floor(i / width));
    });
    if ((right - left + 1) / (height - top) >= STANDS_BELOW) return false;
  }

  const seen = new Uint8Array(mask.length);
  const pieces: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (seen[start] || mask[start]! <= 200) continue;
    let size = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const at = stack.pop()!;
      size++;
      const x = at % width;
      for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
        if (next >= 0 && next < mask.length && !seen[next] && mask[next]! > 200) {
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
    pieces.push(size);
  }
  return Math.max(...pieces) >= solid * 0.9;
}

/** The model's mask of the main subject of a picture: 0 to 255 per pixel, at the picture's size. */
export type Segmenter = (frame: Buffer) => Promise<{ mask: Uint8Array; width: number; height: number }>;

/** Loads the model on first use and keeps it, so cut-outs and outlines share one copy. */
export function createSegmenter(modelDir: string): Segmenter {
  let loading: Promise<Segmenter> | undefined;

  async function load(): Promise<Segmenter> {
    const { AutoModel, AutoProcessor, RawImage, env } = await import("@huggingface/transformers");
    env.cacheDir = modelDir;
    const model = await AutoModel.from_pretrained(MODEL, { dtype: "fp32", device: "cpu" });
    const processor = await AutoProcessor.from_pretrained(MODEL);
    return async (frame: Buffer) => {
      const image = await RawImage.fromBlob(new Blob([new Uint8Array(frame)]));
      const { pixel_values } = await processor(image);
      const { output_image } = await model({ input_image: pixel_values });
      const mask = await RawImage.fromTensor(output_image[0].sigmoid().mul(255).to("uint8")).resize(image.width, image.height);
      return { mask: new Uint8Array(mask.data), width: image.width, height: image.height };
    };
  }

  return async (frame) => {
    loading ??= load().catch((error) => {
      loading = undefined;
      throw error;
    });
    return (await loading)(frame);
  };
}

export function createCutter(modelDir: string, cacheDir: string, segment: Segmenter = createSegmenter(modelDir)): Cutter {
  return async (file, signal) => {
    // Library files are named by their content, so a result holds for good.
    const name = path.basename(file, path.extname(file));
    const cut = path.join(cacheDir, `${name}.png`);
    const refused = path.join(cacheDir, `${name}.none`);
    if (existsSync(cut)) return cut;
    if (existsSync(refused)) return undefined;
    await mkdir(cacheDir, { recursive: true });

    const still = path.join(cacheDir, `${name}.frame.png`);
    try {
      const footage = /\.(?:mp4|mov|webm)$/.test(file);
      const filter = footage ? "thumbnail=90,scale=1280:-2" : "scale='min(1280,iw)':-2";
      await runTool("ffmpeg", ["-y", "-v", "error", "-i", file, "-vf", filter, "-frames:v", "1", "-update", "1", still], signal);
      const frame = await readFile(still);
      const { mask, width, height } = await segment(frame);
      if (!cleanSubject(mask, width, height)) {
        await writeFile(refused, "");
        return undefined;
      }

      let left = width;
      let top = height;
      let right = 0;
      let bottom = 0;
      mask.forEach((value, i) => {
        if (value <= 200) return;
        const x = i % width;
        const y = Math.floor(i / width);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      });
      const rgb = await sharp(frame).removeAlpha().toColourspace("srgb").raw().toBuffer();
      const whole = await sharp(rgb, { raw: { width, height, channels: 3 } })
        .joinChannel(Buffer.from(mask), { raw: { width, height, channels: 1 } })
        .png()
        .toBuffer();
      await sharp(whole)
        .extract({ left, top, width: right - left + 1, height: bottom - top + 1 })
        .resize(LONGEST_SIDE, LONGEST_SIDE, { fit: "inside", withoutEnlargement: true })
        .png()
        .toFile(cut);
      return cut;
    } finally {
      await rm(still, { force: true });
    }
  };
}
