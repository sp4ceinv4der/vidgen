import assert from "node:assert/strict";
import test from "node:test";
import { bestLogo } from "../src/media/logos.ts";
import type { StockItem } from "../src/providers/stock/types.ts";

const item = (file: string): StockItem => ({
  provider: "wikimedia", kind: "image", pageUrl: `https://commons.wikimedia.org/wiki/File:${file}`, fileUrl: "https://x", previewUrl: "https://x",
  title: file, width: 800, height: 300, origin: "archival", licence: "public-domain", credit: "x",
});

test("picks the company's own logo, not an old version or another product's", () => {
  const found = bestLogo("Oracle", [item("Oracle_Certified_Master_Logo.svg"), item("Oracle_Logo.svg"), item("Oracle_logo_(1990).svg"), item("Oracle_Corporation_headquarters.jpg")]);
  assert.match(found!.pageUrl, /Oracle_Logo\.svg$/);
  assert.equal(bestLogo("Oracle", [item("Microsoft_logo.svg"), item("Oracle_Cloud_Store.svg")]), undefined);
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { frameColour } from "../src/media/logos.ts";
import { visualSchema } from "../src/render/templates.ts";

test("the frame takes the logo's colour, and is orange for a grey logo", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "logo colours "));
  try {
    await sharp({ create: { width: 80, height: 40, channels: 3, background: "#1a56db" } }).png().toFile(path.join(folder, "blue.png"));
    await sharp({ create: { width: 80, height: 40, channels: 3, background: "#777777" } }).png().toFile(path.join(folder, "grey.png"));
    const blue = await frameColour(folder, "blue.png");
    assert.ok(parseInt(blue.slice(5, 7), 16) > parseInt(blue.slice(1, 3), 16), `blue expected, got ${blue}`);
    assert.equal(await frameColour(folder, "grey.png"), "#ff8a1f");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a picture card needs no name", () => {
  const source = `media/${"a".repeat(64)}.mp4`;
  const card = { template: "logo", picture: { file: `media/${"b".repeat(64)}.png`, credit: "Own picture" } };
  assert.ok(visualSchema.parse({ template: "clip", source, overlay: card }));
});
