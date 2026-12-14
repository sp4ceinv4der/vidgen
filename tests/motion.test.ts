// Moving cut-outs from footage. The model is a stand-in that takes everything bright as the subject.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { runTool } from "../src/ffmpeg.ts";
import type { Segmenter } from "../src/media/cutout.ts";
import { cutMotion, describeMotion, keepSubject, longestRun, loopLength, readMotion, wholeInFrame } from "../src/media/motion.ts";

const bright: Segmenter = async (frame) => {
  const { data, info } = await sharp(frame).greyscale().raw().toBuffer({ resolveWithObject: true });
  return { mask: new Uint8Array(data.map((v) => (v > 128 ? 255 : 0))), width: info.width, height: info.height };
};

/** Two seconds of a white 40 x 100 box on black, at x and y (x may use the time t). */
async function footage(folder: string, name: string, x: string, y: number) {
  const file = path.join(folder, `${name}.mp4`);
  const graph = `color=c=black:s=320x180:d=2:r=25[back];color=c=white:s=40x100:d=2:r=25[box];[back][box]overlay=x='${x}':y=${y}`;
  await runTool("ffmpeg", ["-y", "-v", "error", "-filter_complex", graph, "-pix_fmt", "yuv420p", file]);
  return file;
}

test("the subject is the largest shape and those near its size, not specks", () => {
  const width = 40;
  const mask = new Uint8Array(40 * 40);
  const fill = (x: number, y: number, w: number, h: number, value = 255) => {
    for (let row = y; row < y + h; row++) mask.fill(value, row * width + x, row * width + x + w);
  };
  fill(4, 4, 6, 12); // the subject
  fill(12, 6, 4, 4); // a sign beside it, big enough to keep
  fill(36, 36, 1, 1); // a speck
  fill(30, 2, 3, 1, 90); // a soft haze far from both
  const subject = keepSubject(mask, 40, 40)!;
  assert.deepEqual([subject.left, subject.top, subject.right, subject.bottom], [4, 4, 15, 15]);
  assert.equal(subject.alpha[36 * 40 + 36], 0);
  assert.equal(subject.alpha[2 * 40 + 30], 0);
  assert.equal(subject.alpha[6 * 40 + 12], 255);
  assert.ok(wholeInFrame(subject, 40, 40));
  assert.ok(!wholeInFrame({ ...subject, left: 0 }, 40, 40), "cut by the side of the frame");
  assert.ok(!wholeInFrame({ ...subject, top: 1 }, 40, 40), "cut by the top");
});

test("the longest clean stretch is used, cut where it loops best", () => {
  assert.deepEqual(longestRun([false, true, true, false, true, true, true]), [4, 7]);
  assert.deepEqual(longestRun([false, false]), [0, 0]);
  const shapes = [0, 1, 2, 3, 0.1, 1, 2, 3].map((v) => new Uint8Array([v * 50, 200 - v * 50]));
  assert.equal(loopLength(shapes, 2), 4, "frame 4 is nearly frame 0 again");
});

test("the sheet layout is recorded in the library description", () => {
  const cut = { file: "x.png", frames: 30, columns: 8, rate: 12, moving: "left" as const, pace: 0.3 };
  const description = describeMotion(cut, "A man walking");
  assert.match(description, /: A man walking$/);
  assert.deepEqual(readMotion(description), { frames: 30, columns: 8, rate: 12, moving: "left" });
  assert.equal(readMotion("Cut-out: A man walking"), undefined);
});

test("a subject moving through footage becomes a looping sheet of frames, held still in its cell", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "motion "));
  try {
    const walking = await footage(folder, "walking", "40+t*30", 40);
    const cut = (await cutMotion(bright, walking, path.join(folder, "out", "walking.png"), { seconds: 2 }))!;
    assert.ok(cut, "a clean run");
    assert.equal(cut.moving, "right");
    assert.ok(Math.abs(cut.pace - 0.3) < 0.05, `pace ${cut.pace}`);
    assert.ok(cut.frames >= 12 && cut.frames <= 24, `${cut.frames} frames`);
    const sheet = await sharp(cut.file).metadata();
    assert.equal(sheet.height, Math.ceil(cut.frames / cut.columns) * 480);
    assert.equal(sheet.width! % cut.columns, 0);

    // Only frames with all of the subject in the picture: this one leaves through the right edge.
    const leaving = await footage(folder, "leaving", "200+t*60", 40);
    const partial = (await cutMotion(bright, leaving, path.join(folder, "out", "leaving.png"), { seconds: 2 }))!;
    assert.ok(partial.frames < 24);
    // A subject just below the top: the room left above its head reaches past the picture.
    const high = await footage(folder, "high", "100", 2);
    assert.ok((await cutMotion(bright, high, path.join(folder, "out", "high.png"), { seconds: 2 }))?.frames);
    // And none at all when the top of the frame cuts it throughout.
    const cropped = await footage(folder, "cropped", "40+t*30", 0);
    assert.equal(await cutMotion(bright, cropped, path.join(folder, "out", "cropped.png"), { seconds: 2 }), undefined);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
