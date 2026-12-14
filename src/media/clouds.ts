// Lifts a cloud out of a photograph of a blue sky, by colour, on this computer. The cut-out model
// wants a subject with crisp edges and refuses clouds, which are nothing but soft edge; here each
// pixel is as clear as it is blue against the photograph's own sky, so a cloud keeps its wisps and
// its grey underside. Only whole clouds are kept: one the photograph cuts off is left out.
import sharp from "sharp";

const LONGEST_SIDE = 1600;
/** The feathering, in pixels, around the kept cloud: its wisps, but not its neighbours. */
const FEATHER = 14;

/**
 * How much of each pixel is cloud, 0 to 255: clear where it is as blue as the sky, solid where it
 * is grey or white. Undefined when the picture has no blue sky to measure against.
 */
export function skyMask(rgb: Uint8Array, width: number, height: number): Uint8Array | undefined {
  const n = width * height;
  const blueness = new Float32Array(n);
  for (let i = 0; i < n; i++) blueness[i] = rgb[i * 3 + 2]! - (rgb[i * 3]! + rgb[i * 3 + 1]!) / 2;
  // The sky is the bluest tenth of the picture.
  const sky = [...blueness].sort((a, b) => a - b)[Math.floor(n * 0.9)]!;
  if (sky < 30) return undefined;
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const cloud = Math.min(1, Math.max(0, 1 - blueness[i]! / (sky * 0.75)));
    mask[i] = Math.round(cloud ** 1.3 * 255);
  }
  return mask;
}

export interface Cloud {
  /** 1 where a pixel belongs to this cloud. */
  inside: Uint8Array;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The biggest whole clouds, largest first: none the frame cuts off, none too small to show. */
export function wholeClouds(mask: Uint8Array, width: number, height: number, most = 4): Cloud[] {
  const label = new Int32Array(width * height).fill(-1);
  const queue = new Int32Array(width * height);
  const found: { id: number; size: number; left: number; top: number; right: number; bottom: number }[] = [];
  let id = 0;
  for (let start = 0; start < mask.length; start++) {
    if (mask[start]! < 128 || label[start] !== -1) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    label[start] = id;
    const box = { id, size: 0, left: width, top: height, right: 0, bottom: 0 };
    while (head < tail) {
      const i = queue[head++]!;
      const x = i % width;
      const y = (i - x) / width;
      box.left = Math.min(box.left, x);
      box.right = Math.max(box.right, x);
      box.top = Math.min(box.top, y);
      box.bottom = Math.max(box.bottom, y);
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (j < 0 || j >= mask.length || mask[j]! < 128 || label[j] !== -1) continue;
        label[j] = id;
        queue[tail++] = j;
      }
    }
    box.size = tail;
    const cut = box.left <= 1 || box.top <= 1 || box.right >= width - 2 || box.bottom >= height - 2;
    if (!cut && tail >= mask.length * 0.006) found.push(box);
    id++;
  }
  return found
    .sort((a, b) => b.size - a.size)
    .slice(0, most)
    .map(({ id, left, top, right, bottom }) => {
      const inside = new Uint8Array(mask.length);
      for (let i = 0; i < mask.length; i++) if (label[i] === id) inside[i] = 1;
      return { inside, left, top, right, bottom };
    });
}

/** A box blur of a 0/1 map, both ways: how near each pixel is to the kept cloud. */
function near(inside: Uint8Array, width: number, height: number, radius: number): Float32Array {
  const across = new Float32Array(inside.length);
  for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let x = -radius; x < width; x++) {
      if (x + radius < width) sum += inside[y * width + x + radius]!;
      if (x - radius - 1 >= 0) sum -= inside[y * width + x - radius - 1]!;
      if (x >= 0) across[y * width + x] = sum;
    }
  }
  const out = new Float32Array(inside.length);
  const span = (radius * 2 + 1) ** 2;
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = -radius; y < height; y++) {
      if (y + radius < height) sum += across[(y + radius) * width + x]!;
      if (y - radius - 1 >= 0) sum -= across[(y - radius - 1) * width + x]!;
      if (y >= 0) out[y * width + x] = sum / span;
    }
  }
  return out;
}

/**
 * Writes each whole cloud as a PNG on nothing (output-1.png, output-2.png, ...) and returns their
 * paths, largest first: none when the sky is not blue or every cloud runs off the picture.
 */
export async function cutClouds(file: string, output: string, most = 4): Promise<string[]> {
  const { data, info } = await sharp(file)
    .resize(LONGEST_SIDE, LONGEST_SIDE, { fit: "inside", withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const mask = skyMask(data, width, height);
  if (!mask) return [];
  const files: string[] = [];
  for (const [k, cloud] of wholeClouds(mask, width, height, most).entries()) {
    const closeness = near(cloud.inside, width, height, FEATHER);
    const rgba = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = data[i * 3]!;
      rgba[i * 4 + 1] = data[i * 3 + 1]!;
      rgba[i * 4 + 2] = data[i * 3 + 2]!;
      rgba[i * 4 + 3] = Math.round(mask[i]! * Math.min(1, closeness[i]! * 3));
    }
    const left = Math.max(0, cloud.left - FEATHER);
    const top = Math.max(0, cloud.top - FEATHER);
    const out = output.replace(/\.png$/, `-${k + 1}.png`);
    await sharp(rgba, { raw: { width, height, channels: 4 } })
      .extract({ left, top, width: Math.min(width, cloud.right + FEATHER + 1) - left, height: Math.min(height, cloud.bottom + FEATHER + 1) - top })
      .png()
      .toFile(out);
    files.push(out);
  }
  return files;
}
