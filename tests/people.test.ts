import assert from "node:assert/strict";
import test from "node:test";
import { bestPortrait } from "../src/media/people.ts";
import type { StockItem } from "../src/providers/stock/types.ts";
import { checkVisual, PENDING_PICTURE } from "../src/planning/visuals.ts";

const item = (file: string, width = 800, height = 1000): StockItem => ({
  provider: "wikimedia", kind: "image", pageUrl: `https://commons.wikimedia.org/wiki/File:${file}`, fileUrl: "x", previewUrl: "x",
  title: file, width, height, origin: "archival", licence: "cc-by", credit: "c",
});

test("a portrait is a picture named for the person, not a group or a wrong person", () => {
  const best = bestPortrait("Tim Berners-Lee", [
    item("Tim_Berners-Lee_with_Bill_Gates.jpg"),
    item("Someone_Else.jpg"),
    item("Tim_Berners-Lee_CP_2.jpg"),
  ]);
  assert.match(best!.pageUrl, /Tim_Berners-Lee_CP_2/);
  assert.equal(bestPortrait("Tim Berners-Lee", [item("Someone_Else.jpg")]), undefined);
  assert.equal(bestPortrait("Madonna", [item("Madonna.jpg")]), undefined);
});

test("the planner may propose a portrait or a company card without a picture", () => {
  const portrait = checkVisual({ template: "portrait", json: JSON.stringify({ mood: "idea", lines: [{ text: "An idea" }] }) }, 1, "");
  assert.ok("visual" in portrait);
  assert.equal((portrait as { visual: { picture: unknown } }).visual.picture instanceof Object, true);
  assert.equal((portrait as { visual: { picture: { file: string } } }).visual.picture.file, PENDING_PICTURE.file);
  const brand = checkVisual({ template: "brand", json: JSON.stringify({ name: "Google" }) }, 1, "");
  assert.ok("visual" in brand);
});
