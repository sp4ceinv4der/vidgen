import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { geoDistance } from "d3-geo";
import { describeAnimation } from "../src/library/animations.ts";
import { ROOT_DIR } from "../src/paths.ts";
import { segmentArgs } from "../src/production/compose.ts";
import { loadScript } from "../src/production/script.ts";
import { docGeo, landCrossings, mapData } from "../src/render/map.ts";
import { templateFingerprint } from "../src/render/page.ts";
import { PlaywrightSceneRenderer } from "../src/render/renderer.ts";
import { DESIGN_VERSION, ICONS, imagesIn, visualSchema } from "../src/render/templates.ts";
import { fixture, fixtures } from "./fixtures.ts";

const shipped = loadScript(path.join(ROOT_DIR, "content", "suez-canal.json"));
const maps = shipped.scenes.flatMap((s) => (s.visual.template === "map" ? [{ id: s.id, visual: s.visual }] : []));

describe("sea routes", () => {
  test("the curve passes through every waypoint", () => {
    const waypoints: [number, number][] = [[0, 0], [10, 12], [30, 5], [31, 6], [80, -20]];
    const line = docGeo().curve(waypoints);
    for (const point of waypoints) {
      assert.ok(Math.min(...line.map((p) => geoDistance(p, point))) < 1e-6, `${point}`);
    }
  });

  test("has no corners: direction changes gradually between samples", () => {
    for (const { visual } of maps) {
      for (const route of visual.routes.filter((r) => r.tone !== "water")) {
        const line = docGeo().curve(route.points, 0.25);
        const heading = (i: number) => {
          const [a, b] = [line[i]!, line[i + 1]!];
          return Math.atan2(b[1] - a[1], (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180));
        };
        for (let i = 1; i < line.length - 1; i++) {
          const turn = Math.abs(Math.atan2(Math.sin(heading(i) - heading(i - 1)), Math.cos(heading(i) - heading(i - 1))));
          assert.ok(turn < (25 * Math.PI) / 180, `${route.label} turns ${((turn * 180) / Math.PI).toFixed(0)}° at ${line[i]}`);
        }
      }
    }
  });

  test("the shipped sea routes stay off land", () => {
    for (const { id, visual } of maps) {
      for (const route of visual.routes.filter((r) => r.tone !== "water")) {
        assert.deepEqual(landCrossings(route.points, visual.routeAllowances), [], `${id}: ${route.label}`);
      }
    }
  });

  test("the check does find a route over land", () => {
    assert.ok(landCrossings([[-10, 20], [30, 15]]).length > 20);
  });

  test("rejects a country name Natural Earth does not use", () => {
    const visual = { ...fixture("map"), countries: [{ name: "Atlantis", cue: 0 }] };
    assert.throws(() => mapData(visual), /Unknown country "Atlantis"/);
  });
});

describe("visual cache inputs", () => {
  const renderer = new PlaywrightSceneRenderer();
  const output = { frames: 30, fps: 10, width: 320, height: 180 };

  test("editing an image file invalidates animations that show it", (t) => {
    const folder = path.join(ROOT_DIR, "content", "images", "test-tmp");
    mkdirSync(folder, { recursive: true });
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const file = path.join(folder, "picture.jpg");
    const source = readFileSync(path.join(ROOT_DIR, "content", "images", "suez", "kantara.jpg"));
    writeFileSync(file, source);
    const visual = { ...fixture("title"), image: { file: "content/images/test-tmp/picture.jpg", credit: "x" } };
    const before = describeAnimation(renderer, visual, [], output).contentHash;
    writeFileSync(file, Buffer.concat([source, Buffer.from([0])]));
    assert.notEqual(describeAnimation(renderer, visual, [], output).contentHash, before);
  });

  test("each template has its own fingerprint, and the design has a version", () => {
    assert.equal(new Set(fixtures.map((v) => templateFingerprint(v))).size, fixtures.length);
    assert.ok(DESIGN_VERSION >= 2);
  });

  test("the pictograms the schema offers are exactly those the templates can draw", () => {
    const source = readFileSync(path.join(ROOT_DIR, "src", "render", "web", "icons.js"), "utf8");
    const drawn = [...source.matchAll(/^  ([a-z]+): "/gm)].map((m) => m[1]);
    assert.deepEqual([...drawn].sort(), [...ICONS].sort());
  });

  test("image paths cannot leave content/images", () => {
    for (const file of ["content/images/../secret.jpg", "../x.jpg", "C:/x.jpg", "content/images/a.svg"]) {
      assert.throws(() => visualSchema.parse({ ...fixture("title"), image: { file, credit: "x" } }), file);
    }
  });

  test("every shipped image has a source record", () => {
    const records = readFileSync(path.join(ROOT_DIR, "content", "images", "suez", "SOURCES.md"), "utf8");
    for (const file of imagesIn(shipped.scenes)) assert.ok(records.includes(path.basename(file)), file);
  });

  test("scene transitions reach FFmpeg", () => {
    const clip = { file: "clip", frames: 90 };
    const graph = (transition: "fade" | "dip" | "wipe") => {
      const args = segmentArgs({ fps: 30, transitionFrames: 18, transition, previous: clip, clip, last: false }, "out");
      return args[args.indexOf("-filter_complex") + 1]!;
    };
    assert.match(graph("fade"), /transition=fade:/);
    assert.match(graph("dip"), /transition=fadeblack:/);
    assert.match(graph("wipe"), /transition=smoothleft:/);
  });
});
