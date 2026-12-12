// What a drawn card is dressed with: a still only of what the card is about, and the order of
// libraries searched for a scene. No FFmpeg or network needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Media } from "../src/media/library.ts";
import { dress } from "../src/planning/dress.ts";
import { searchOrder } from "../src/planning/engine.ts";
import type { Visual } from "../src/render/templates.ts";

const footage = (n: number, description: string): Media => ({
  hash: String(n).repeat(64).slice(0, 64),
  kind: "video",
  relativePath: `library/media/${String(n).repeat(64).slice(0, 64)}.mp4`,
  origin: "stock",
  licence: "pixabay",
  credit: `Clip ${n}`,
  sourceUrl: null,
  description,
  width: 1920,
  height: 1080,
  durationSeconds: 20,
  generationId: null,
  createdAt: 0,
});

const clip = (item: Media) => ({ chapter: "Inside", narration: ["Footage plays."], visual: { template: "clip", source: item.relativePath.replace(/^library\//, "") } as Visual });
const card = (text: string, narration = text) => ({ chapter: "Inside", narration: [narration], visual: { template: "kinetic", lines: [{ text }], motif: "none" } as Visual });
const pictureOf = (scene: { visual: Visual }) => ("picture" in scene.visual ? scene.visual.picture?.file : undefined);

test("a card shows only a still of what it is about, matched across the whole video", () => {
  const lines = footage(1, "linemen, maintenance of a high-voltage overhead power line, pylon");
  const servers = footage(2, "data center aisle, servers, racks, blinking lights");
  const heat = footage(3, "thermometer, temperature, heat, heatwave, summer sun");
  const filler = footage(4, "city street, traffic, pedestrians");
  const scenes = [
    clip(lines),
    clip(filler),
    card("Training: teaching the model, for weeks.", "Training takes thousands of chips running for weeks."),
    clip(servers),
    clip(filler),
    card("Heat is the enemy.", "The temperature kept rising."),
    clip(heat),
    clip(filler),
    card("Many thousands of servers.", "Rows of servers farther than you can see."),
  ];
  const dressed = dress(scenes, "There Is No Cloud", [lines, servers, heat, filler]);
  assert.equal(pictureOf(dressed[2]!), undefined, "power lines have nothing to do with training a model");
  assert.equal(pictureOf(dressed[5]!), undefined, "the thermometer clip is the very next scene");
  assert.equal(pictureOf(dressed[8]!), "media/" + "2".repeat(64) + ".mp4", "servers go with the card about servers");
});

test("a question card stays without a picture, and a picture chosen by hand is kept", () => {
  const servers = footage(2, "servers in racks");
  const own = { file: `media/${"9".repeat(64)}.png`, credit: "Own" };
  const scenes = [
    clip(servers),
    clip(footage(4, "street")),
    card("Where do the servers live?"),
    { ...card("Servers everywhere."), visual: { template: "kinetic", lines: [{ text: "Servers everywhere." }], motif: "none", picture: own } as Visual },
  ];
  const dressed = dress(scenes, "Doc", [servers]);
  assert.equal(pictureOf(dressed[2]!), undefined);
  assert.equal(pictureOf(dressed[3]!), own.file);
});

test("a scene dated well in the past looks for a period photograph before footage", () => {
  const now = new Date("2026-12-12");
  assert.deepEqual(searchOrder("1950s", now), ["image", "video"]);
  assert.deepEqual(searchOrder("1969", now), ["image", "video"]);
  assert.deepEqual(searchOrder("2022", now), ["video", "image"]);
  assert.deepEqual(searchOrder("", now), ["video"]);
});
