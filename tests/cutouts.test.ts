// Which pictures are cut out, and which masks are good enough to show. The model is a stand-in.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runTool } from "../src/ffmpeg.ts";
import { cleanSubject } from "../src/media/cutout.ts";
import { addMedia, mediaReference } from "../src/media/library.ts";
import { addCutouts } from "../src/planning/cutouts.ts";
import type { Script } from "../src/production/script.ts";
import { destroy, testApp } from "./helpers.ts";

const mask = (...boxes: [number, number, number, number, number?][]) => {
  const pixels = new Uint8Array(100 * 100);
  for (const [x, y, w, h, value = 255] of boxes) {
    for (let row = y; row < y + h; row++) pixels.fill(value, row * 100 + x, row * 100 + x + w);
  }
  return cleanSubject(pixels, 100, 100);
};

test("only one clear subject counts as a clean cut", () => {
  assert.ok(mask([30, 30, 40, 70]));
  assert.ok(!mask([45, 45, 10, 10]), "too small");
  assert.ok(!mask([2, 2, 96, 70]), "nearly the whole picture");
  assert.ok(!mask([30, 0, 30, 60]), "sliced by the top of the frame");
  assert.ok(!mask([60, 30, 40, 40]), "sliced by the side");
  assert.ok(!mask([10, 70, 80, 30]), "a wide shape sliced along the bottom");
  assert.ok(!mask([30, 30, 40, 40], [0, 0, 100, 20, 120]), "hazy edges");
  assert.ok(!mask(...[0, 1, 2, 3, 4, 5, 6, 7].map((i): [number, number, number, number] => [i * 12, 40, 9, 12])), "in pieces");
});

test("some pictured cards get a cut-out, which keeps its source's licence and credit", async () => {
  const context = testApp(mkdtempSync(path.join(tmpdir(), "cutouts ")));
  const { app, dataDir } = context;
  const folder = mkdtempSync(path.join(tmpdir(), "cutout files "));
  try {
    const picture = async (name: string, colour: string) => {
      const file = path.join(folder, `${name}.png`);
      await runTool("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${colour}:s=64x64`, "-frames:v", "1", file]);
      return file;
    };
    const info = { origin: "stock" as const, licence: "cc0" as const, credit: "Photo: Ann", description: "A ship", sourceUrl: "https://library.example/ship" };
    const source = await addMedia({ db: app.db, dataDir }, await picture("ship", "blue"), info);
    const cut = await picture("cut", "red");
    const card = (id: string) => ({
      id,
      visual: { template: "kinetic", picture: { file: mediaReference(source), credit: source.credit } },
    });
    const script = { scenes: ["a", "b", "c", "d"].map(card) } as unknown as Script;
    const pictures = (result: Script) => result.scenes.map((s) => (s.visual as { picture: { cutout?: boolean; credit: string } }).picture);

    const cutOut = pictures(await addCutouts({ db: app.db, dataDir, cutter: async () => cut }, script));
    assert.deepEqual(cutOut.map((p) => p.cutout ?? false), [true, false, false, true]);
    assert.equal(cutOut[0]!.credit, "Photo: Ann");

    // A photograph kept whole by hand is never cut, and counts as a whole one for the spacing.
    const whole = structuredClone(script);
    (whole.scenes[0]!.visual as { picture: { cutout?: boolean } }).picture.cutout = false;
    const kept = pictures(await addCutouts({ db: app.db, dataDir, cutter: async () => cut }, whole));
    assert.deepEqual(kept.map((p) => p.cutout), [false, true, undefined, undefined]);

    const none = pictures(await addCutouts({ db: app.db, dataDir, cutter: async () => undefined }, script));
    assert.ok(none.every((p) => !p.cutout));
    const failing = async () => Promise.reject(new Error("no model"));
    assert.ok(pictures(await addCutouts({ db: app.db, dataDir, cutter: failing }, script)).every((p) => !p.cutout));
  } finally {
    destroy(context);
    rmSync(folder, { recursive: true, force: true });
  }
});
