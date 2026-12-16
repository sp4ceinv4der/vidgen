// Drawn figures in cut-out scenes played by library cut-outs the owner has cast.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runTool } from "../src/ffmpeg.ts";
import { castCutout, isAirborne, listCast, type CastMember } from "../src/media/cast.ts";
import { addMedia, mediaReference } from "../src/media/library.ts";
import { castScenes, recast } from "../src/planning/cast.ts";
import { visualSchema } from "../src/render/templates.ts";
import { destroy, testApp } from "./helpers.ts";

const hash = (n: number) => `media/${String(n).padStart(64, "0")}.png`;
const member = (n: number, part: Partial<CastMember>): CastMember => ({
  file: hash(n), credit: `Video: ${n} / Pixabay`, role: "walker", view: "side", faces: "right", ...part,
});
const steps = { frames: 48, columns: 12, rate: 12 };

const stopmotion = (params: Record<string, unknown>) => {
  const visual = visualSchema.parse({ template: "stopmotion", ...params });
  if (visual.template !== "stopmotion") throw new Error("not a stop-motion scene");
  return visual;
};

test("a scene's people and vehicles are played by cut-outs, walkers only by footage", () => {
  const cast = [
    member(1, { motion: steps }),
    member(2, { role: "walker", view: "side" }), // a still photograph of someone mid-step
    member(3, { role: "car", faces: "left" }),
    member(4, { role: "speaker", view: "toward" }),
  ];
  const visual = stopmotion({
    actors: [
      { kind: "person", action: "walk", from: 0, to: 1 },
      { kind: "car", from: 1, to: 0, cue: 1 },
      { kind: "person", action: "megaphone", at: 0.9, facing: "left" },
    ],
  });
  const played = recast(visual, cast, 0)!;
  assert.deepEqual(played.actors.map((a) => [a.kind, a.action, a.picture?.file]), [
    ["picture", "walk", hash(1)],
    ["picture", "drive", hash(3)],
    ["picture", "pump", hash(4)],
  ]);
  assert.deepEqual(played.actors[0]!.motion, steps, "the walker carries its frames");
  assert.equal(played.actors[1]!.flip, true, "a car photographed facing left is turned");
  assert.equal(played.actors[2]!.facing, "left", "and a figure keeps the way it was told to look");
  assert.ok(played.actors.every((a) => a.picture?.cutout && a.picture.credit));
});

test("planes keep flying, taxiing or standing; trucks drive", () => {
  const cast = [member(21, { role: "plane", faces: "left" }), member(23, { role: "plane" }), member(22, { role: "truck" })];
  const visual = stopmotion({
    setting: "airport",
    actors: [
      { kind: "plane", from: 0, to: 1, altitude: 0, climb: 0.7 },
      { kind: "plane", action: "stand", at: 0.7 },
      { kind: "truck", from: 1, to: 0 },
    ],
  });
  const played = recast(visual, cast, 0)!;
  assert.deepEqual(played.actors.map((a) => [a.kind, a.action, a.picture?.file]), [
    ["picture", "fly", hash(21)],
    ["picture", "stand", hash(23)],
    ["picture", "drive", hash(22)],
  ]);
  assert.equal(played.actors[0]!.climb, 0.7, "the flight path is kept");
  assert.equal(played.actors[0]!.flip, true);
  assert.equal(played.actors[0]!.print, "colour");
});

test("a plane photographed in the air never taxis; flights prefer it", () => {
  assert.equal(isAirborne("Cut-out: Boeing 747 climbing after take-off"), true);
  assert.equal(isAirborne("Cut-out: a plain white twin-engine passenger jet, parked"), false);
  const cast = [member(31, { role: "plane", airborne: true }), member(32, { role: "plane" }), member(33, { role: "plane" })];
  const visual = stopmotion({
    setting: "airport",
    actors: [
      { kind: "plane", action: "drive", from: 0, to: 0.5 },
      { kind: "plane", action: "stand", at: 0.8 },
      { kind: "plane", from: 0, to: 1, altitude: 0.6 },
    ],
  });
  for (const turn of [0, 1, 2]) {
    const played = recast(visual, cast, turn)!;
    assert.ok(played.actors.slice(0, 2).every((a) => a.picture!.file !== hash(31)), `turn ${turn}: a tilted plane on the ground`);
    assert.equal(played.actors[2]!.picture!.file, hash(31), `turn ${turn}: the flight takes the picture taken in flight`);
  }
  // With only pictures taken in flight, a plane on the ground cannot be played, so the scene keeps its drawn planes.
  assert.equal(recast(visual, [member(31, { role: "plane", airborne: true })], 0), undefined);
});

test("a scene is recast whole, or loses whoever the cast cannot play", () => {
  const cast = [member(1, { motion: steps }), member(3, { role: "car" })];
  const bicycle = stopmotion({ actors: [{ kind: "person", action: "walk", from: 0, to: 1 }, { kind: "bicycle", from: 0, to: 1 }] });
  assert.equal(recast(bicycle, cast, 0), undefined, "no cast cyclist, so the puppets stay");
  const still = stopmotion({ actors: [{ kind: "person", action: "walk", from: 0, to: 1 }] });
  assert.equal(recast(still, [member(2, {})], 0), undefined, "a still photograph does not walk");
  const scenes = [{ visual: bicycle }, { visual: still }];
  const played = castScenes(scenes, cast);
  assert.deepEqual(
    (played[0]!.visual as typeof bicycle).actors.map((a) => [a.kind, a.picture?.file]),
    [["picture", hash(1)]],
    "the walker is cast and the cyclist, with no picture to play it, leaves: no drawn puppet among photographs",
  );
  assert.deepEqual(castScenes([{ visual: still }], [member(3, { role: "car" })])[0], { visual: still }, "nobody to play anyone: the scene is left as it was");
});

test("a marching crowd filmed from behind walks away, footage in front, placards kept", () => {
  const cast = [
    member(11, { view: "away", motion: steps }),
    member(12, { view: "away", motion: steps }),
    member(13, { role: "bystander", view: "away" }),
    member(14, { role: "cheering", view: "away" }),
  ];
  const visual = stopmotion({
    crowd: { count: 20, action: "march", signs: ["Ask us first"], from: 0, to: 0.7 },
    actors: [{ kind: "person", action: "sign", sign: "Hands off", from: 0, to: 0.5 }],
  });
  const played = recast(visual, cast, 0)!;
  const crowd = played.crowd!;
  assert.equal(crowd.action, "away");
  assert.deepEqual(crowd.signs, ["Ask us first", "Hands off"], "the drawn protester's placard joins the crowd's");
  assert.equal(played.actors.length, 0);
  // The template puts every third picture in the front row; nobody is used twice.
  assert.deepEqual(crowd.pictures.map((p) => Boolean(p.motion)), [false, false, true, true]);
  assert.equal(new Set(crowd.pictures.map((p) => p.file)).size, crowd.pictures.length);
  // From the side, the crowd keeps marching across.
  const across = recast(visual, [member(21, { motion: steps }), member(22, { motion: steps })], 0)!;
  assert.equal(across.crowd!.action, "march");
});

test("only cut-outs the owner has looked at are cast, with the layout of moving ones", async () => {
  const context = testApp(mkdtempSync(path.join(tmpdir(), "cast ")));
  const { app, dataDir } = context;
  const folder = mkdtempSync(path.join(tmpdir(), "cast files "));
  try {
    const picture = async (name: string, colour: string) => {
      const file = path.join(folder, `${name}.png`);
      await runTool("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${colour}:s=64x64`, "-frames:v", "1", file]);
      return file;
    };
    const info = { origin: "stock" as const, licence: "pixabay" as const, credit: "Video: Ann / Pixabay", sourceUrl: "https://pixabay.com/videos/id-1/" };
    const photo = await addMedia({ db: app.db, dataDir }, await picture("photo", "blue"), { ...info, description: "a street" });
    const sheet = await addMedia({ db: app.db, dataDir }, await picture("sheet", "red"), {
      ...info,
      description: "Moving cut-out (30 frames, 10 across, 12 fps, left): man, walking",
    });
    assert.throws(() => castCutout(app.db, mediaReference(photo), { role: "walker", view: "side", faces: "right" }), /not a cut-out/);
    castCutout(app.db, mediaReference(sheet), { role: "walker", view: "side", faces: "left" });
    castCutout(app.db, mediaReference(sheet), { role: "walker", view: "away", faces: "right" });
    assert.deepEqual(listCast(app.db), [
      { file: mediaReference(sheet), credit: "Video: Ann / Pixabay", role: "walker", view: "away", faces: "right", motion: { frames: 30, columns: 10, rate: 12 } },
    ]);
  } finally {
    destroy(context);
    rmSync(folder, { recursive: true, force: true });
  }
});

test("only people filmed from the side walk across; marchers face where they go", () => {
  const cast = [
    member(31, { view: "away", motion: steps }),
    member(32, { view: "side", faces: "left", motion: steps }),
    member(33, { role: "bystander", view: "toward" }),
  ];
  const visual = stopmotion({
    actors: [
      { kind: "person", action: "walk", from: 1, to: 0.7 },
      { kind: "person", action: "walk", from: 0, to: 0.35 },
    ],
  });
  const played = recast(visual, cast, 0)!;
  assert.deepEqual(played.actors.map((a) => [a.picture?.file, a.action]), [
    [hash(32), "walk"],
    [hash(33), "bob"],
  ], "the one filmed from behind never slides sideways; a bystander stands in");
  assert.equal(played.actors[1]!.at, 0.35, "where the walk would have ended");

  const march = recast(stopmotion({ actors: [], crowd: { count: 6, action: "march", from: 1, to: 0.2 } }), [
    member(41, { faces: "left", motion: steps }),
    member(42, { faces: "right", motion: steps }),
  ], 0)!;
  assert.deepEqual(march.crowd!.pictures.map((p) => p.faces).sort(), ["left", "right"], "each marcher keeps the way its picture faces");
});
