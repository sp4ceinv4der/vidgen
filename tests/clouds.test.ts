import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { cutClouds, skyMask, wholeClouds } from "../src/media/clouds.ts";

/** A blue sky 200 by 100 with white discs: one whole, one cut off by the right edge. */
function sky(): Uint8Array {
  const w = 200;
  const h = 100;
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const cloud = Math.hypot(x - 60, y - 50) < 22 || Math.hypot(x - 195, y - 50) < 20;
      rgb.set(cloud ? [236, 238, 240] : [70, 130, 210], i);
    }
  }
  return rgb;
}

test("clouds are solid, the blue sky clear, and only whole clouds are kept", () => {
  const mask = skyMask(sky(), 200, 100)!;
  assert.ok(mask[50 * 200 + 60]! > 230, "the middle of a cloud");
  assert.equal(mask[10 * 200 + 10], 0, "the sky");
  const clouds = wholeClouds(mask, 200, 100);
  assert.equal(clouds.length, 1, "the cloud the edge cuts off is left out");
  assert.ok(Math.abs(clouds[0]!.left - 38) <= 1 && Math.abs(clouds[0]!.right - 82) <= 1);
  // A grey picture has no sky to measure against.
  assert.equal(skyMask(new Uint8Array(30).fill(128), 10, 1), undefined);
});

test("a cloud is written on nothing, feathered, at the size of its box", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "clouds-"));
  try {
    const source = path.join(dir, "sky.png");
    await sharp(Buffer.from(sky()), { raw: { width: 200, height: 100, channels: 3 } }).png().toFile(source);
    const [file] = await cutClouds(source, path.join(dir, "cloud.png"));
    assert.ok(file);
    const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.channels, 4);
    assert.ok(info.width < 80 && info.width > 44, `${info.width} wide`);
    assert.equal(data[3], 0, "its corner is clear");
    const middle = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * 4;
    assert.ok(data[middle + 3]! > 230, "its middle is solid");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
