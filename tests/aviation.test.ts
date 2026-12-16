import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { aviationScenes } from "../scripts/aviation-scenes.ts";
import { recast } from "../src/planning/cast.ts";
import { buildPage, templateFingerprint } from "../src/render/page.ts";
import { cuesIn, imagesIn, visualSchema } from "../src/render/templates.ts";
import { fixture } from "./fixtures.ts";

const examples = aviationScenes((prefix) => ({ file: "media/" + prefix.padEnd(64, "0") + ".png", credit: prefix }));
const output = { width: 2560, height: 1440, fps: 30, frames: 240, cues: { 0: 1.2, 1: 3 } };

test("the window sample retains the licensed layers and neutral aircraft print through scene parsing", () => {
  const visual = visualSchema.parse(examples.find((s) => s.name === "terminal-window")!.visual());
  assert.ok(visual.template === "stopmotion");
  assert.equal(visual.windowTrack, "right");
  assert.equal(imagesIn(visual).length, 5);
  const plane = visual.actors.find((a) => a.action === "fly")!;
  assert.equal(plane.print, "silhouette");
  assert.ok(plane.picture?.credit && plane.picture.cutout);
  assert.equal(fixture("stopmotion").windowTrack, undefined);
  assert.throws(() => visualSchema.parse({ ...visual, windowTrack: "up" }));
  assert.throws(() => visualSchema.parse({ ...visual, picture: { ...visual.picture, file: "../apron.jpg" } }));
  const actor = recast({ ...visual, actors: [{ kind: "plane", print: "silhouette" }] }, [
    { ...plane.picture, role: "plane", faces: "right", view: "side", airborne: true },
  ], 0);
  assert.equal(actor?.actors[0]?.print, "silhouette");
});

test("diagram parameters keep sentence timing and reject unreadable or unsupported layouts", () => {
  for (const sample of examples.slice(1)) {
    const visual = visualSchema.parse(sample.visual());
    assert.deepEqual(cuesIn(visual), [0]);
    assert.match(templateFingerprint(visual), /^[a-f0-9]{64}$/);
    const html = buildPage({ ...output, visual });
    assert.ok(html.includes("window.TEMPLATES." + visual.template + " ="));
    assert.throws(() => visualSchema.parse({ ...visual, cue: -1 }));
  }
  const relay = fixture("relay");
  for (const receivers of [relay.receivers.slice(1), [...relay.receivers, ...relay.receivers], [{ device: "unknown", label: "X" }, ...relay.receivers]]) {
    assert.throws(() => visualSchema.parse({ ...relay, receivers }));
  }
  assert.throws(() => visualSchema.parse({ ...fixture("cutaway"), ports: "W".repeat(25) }));
});

// Record the attributes and labels written by the real SVG templates without
// Chromium. Browser layout, fonts and compositing are covered by e2e.test.ts.
function diagram(id: "cutaway" | "relay") {
  const visual = visualSchema.parse(examples.find((s) => s.name === id)!.visual());
  const window = { TEMPLATES: {} as Record<string, (toolkit: object) => void>, DS: {} };
  for (const file of ["design", "templates/" + id]) {
    runInNewContext(readFileSync(new URL("../src/render/web/" + file + ".js", import.meta.url), "utf8"), { window });
  }
  const updates: ((t: number) => void)[] = [];
  const elements: Record<string, string>[] = [];
  const labels = new Map<string, { style: Record<string, string>; dataset: { text?: string } }>();
  window.TEMPLATES[id]!({
    ...window.DS, visual, duration: 5, at: () => 1, on: (update: (t: number) => void) => updates.push(update),
    stage: { classList: { add() {} }, style: {} }, drawing() {}, paper() {}, fit() {}, place: (el: unknown) => el,
    svg(_parent: unknown, _tag: string, attrs = {}) {
      const values: Record<string, string> = { ...attrs };
      elements.push(values);
      return { setAttribute: (key: string, value: string) => { values[key] = String(value); } };
    },
    el(_parent: unknown, _class: string, textContent: string) {
      const element = { textContent, style: {}, dataset: {} };
      labels.set(textContent, element);
      return element;
    },
  });
  const seek = (t: number) => {
    updates.forEach((update) => update(t));
    return JSON.stringify([elements, [...labels.values()]]);
  };
  return { seek, labels };
}

test("the cover lifts before the port callout and arbitrary seeks restore every attribute", () => {
  const { seek, labels } = diagram("cutaway");
  const closed = seek(0);
  assert.equal(labels.get("Housing")!.style.opacity, 0);
  const middle = seek(3.4);
  assert.equal(labels.get("Housing")!.style.opacity, 1);
  assert.equal(labels.get("Network ports")!.style.opacity, 0);
  seek(4.9);
  assert.equal(labels.get("Network ports")!.style.opacity, 1);
  assert.equal(seek(0), closed);
  assert.equal(seek(3.4), middle);
});

test("a conceptual relay receives before dispatch and receivers light in order", () => {
  const { seek, labels } = diagram("relay");
  const before = seek(0);
  assert.equal(labels.get("Conceptual data flow")!.dataset.text, "Conceptual data flow");
  const colour = (name: string) => labels.get(name)!.style.color;
  const idle = colour("Passenger app");
  seek(2);
  assert.notEqual(colour("Gate desk"), idle);
  assert.equal(colour("Flight information"), idle);
  const fan = seek(3.2);
  assert.notEqual(colour("Flight information"), idle);
  assert.equal(colour("Departure board"), idle);
  seek(4.1);
  assert.notEqual(colour("Departure board"), idle);
  assert.equal(colour("Passenger app"), idle);
  seek(4.9);
  assert.notEqual(colour("Passenger app"), idle);
  assert.equal(seek(0), before);
  assert.equal(seek(3.2), fan);
});
