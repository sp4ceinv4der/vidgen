import assert from "node:assert/strict";
import { test } from "node:test";
import { linkMaps, varyMaps } from "../src/planning/dress.ts";
import type { Visual } from "../src/render/templates.ts";

const map = (center: [number, number], zoom: number) =>
  ({ template: "map", heading: "h", camera: [{ center, zoom }], detail: "50m", countries: [], seas: [], routes: [], places: [], routeAllowances: [] }) as unknown as Visual;
const card = { template: "statement" } as unknown as Visual;

test("a map after a nearby map carries on from where it ended", () => {
  const [first, second] = linkMaps([{ visual: map([43, 15], 4) }, { visual: map([56, 26], 6) }]);
  assert.equal(first!.visual.template === "map" && first!.visual.from, undefined);
  assert.deepEqual(second!.visual.template === "map" && second!.visual.from, { center: [43, 15], zoom: 4.4 });
});

test("a distant map, or one after another kind of scene, opens on the globe", () => {
  const far = linkMaps([{ visual: map([43, 15], 4) }, { visual: map([-175, -21], 6) }]);
  assert.equal(far[1]!.visual.template === "map" && far[1]!.visual.from, undefined);
  const after = linkMaps([{ visual: card }, { visual: map([56, 26], 6) }]);
  assert.equal(after[1]!.visual.template === "map" && after[1]!.visual.from, undefined);
});

test("maps get a look per chapter and a different arrival each, unless already set", () => {
  const scenes = [
    { chapter: "a", visual: map([43, 15], 4) },
    { chapter: "a", visual: map([-175, -21], 6) },
    { chapter: "b", visual: map([10, 50], 5) },
    { chapter: "b", visual: { ...map([10, 50], 5), look: "ink", opening: "drift" } as Visual },
    { chapter: "b", visual: card },
  ];
  const [a1, a2, b1, b2, c] = varyMaps(scenes).map((x) => x.visual) as any[];
  assert.equal(a1.look, a2.look);
  assert.notEqual(a1.look, b1.look);
  assert.notEqual(a1.opening, a2.opening);
  assert.deepEqual([b2.look, b2.opening], ["ink", "drift"]);
  assert.equal(c.template, "statement");
});
