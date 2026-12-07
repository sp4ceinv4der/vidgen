import assert from "node:assert/strict";
import { appendFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, test } from "node:test";
import { animationInstances, assets } from "../src/db/schema.ts";
import {
  canonicalJson,
  describeAnimation,
  findReusable,
  getAnimation,
  obtainAnimation,
  reviewAnimation,
} from "../src/library/animations.ts";
import { toAbsolute } from "../src/paths.ts";
import { TEMPLATES, type Visual } from "../src/render/templates.ts";
import { destroy, testApp } from "./helpers.ts";

const chart: Visual = {
  template: "bars",
  heading: "Population",
  unit: "millions",
  bars: [
    { label: "1950", value: 20, cue: 0, highlight: false },
    { label: "2020", value: 100, cue: 1, highlight: true },
  ],
};
const output = { frames: 20, fps: 10, width: 320, height: 180 };
const metadata = { description: "Population chart", tags: ["population"] };

let context: ReturnType<typeof testApp>;
beforeEach(() => (context = testApp()));
afterEach(() => destroy(context));

const describeChart = (visual = chart, cues = [0.5, 1.2], out = output) =>
  describeAnimation(context.renderer, visual, cues, out);
const obtain = (animation = describeChart()) => obtainAnimation(context.app.production, animation, metadata);
const fileOf = (relativePath: string) => toAbsolute(context.dataDir, relativePath);

describe("animation library", () => {
  test("identical inputs reuse the existing asset", async () => {
    const first = await obtain();
    const second = await obtain();
    assert.equal(first.reused, false);
    assert.equal(second.reused, true);
    assert.equal(second.asset.id, first.asset.id);
    assert.equal(context.renderer.calls, 1);
  });

  test("the hash ignores key order and timings the visual does not use", () => {
    assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
    assert.equal(describeChart(chart, [0.5, 1.2, 9]).contentHash, describeChart().contentHash);
  });

  test("changed data, timing or output produce a new asset", async () => {
    const base = describeChart();
    const changed = [
      describeChart({ ...chart, heading: "Population of cities" }),
      describeChart(chart, [0.5, 1.7]),
      describeChart(chart, [0.5, 1.2], { ...output, frames: 30 }),
      describeChart(chart, [0.5, 1.2], { ...output, width: 640, height: 360 }),
      describeChart(chart, [0.5, 1.2], { ...output, fps: 20 }),
    ];
    assert.equal(new Set([base, ...changed].map((a) => a.contentHash)).size, 6);
    await obtain(base);
    assert.equal((await obtain(changed[0])).reused, false);
    assert.equal(context.renderer.calls, 2);
  });

  test("a new template version or changed template source invalidates the cache", async (t) => {
    await obtain();
    const original = TEMPLATES.bars.version;
    t.after(() => (TEMPLATES.bars.version = original));
    TEMPLATES.bars.version = original + 1;
    assert.equal((await obtain()).reused, false);

    context.renderer.templateSource = "edited";
    assert.equal((await obtain()).reused, false);
    assert.equal(context.renderer.calls, 3);
  });

  test("missing, truncated or altered files are not reused", async () => {
    const { asset } = await obtain();
    const hash = describeChart().contentHash;
    const damage = [
      () => rmSync(fileOf(asset.relativePath)),
      () => appendFileSync(fileOf(asset.relativePath), "x"),
      () => writeFileSync(fileOf(asset.relativePath), Buffer.alloc(statSync(fileOf(asset.relativePath)).size)),
    ];
    for (const [i, corrupt] of damage.entries()) {
      corrupt();
      assert.equal(findReusable(context.app.production, hash), undefined, `case ${i}`);
      assert.equal((await obtain()).reused, false, `case ${i}`);
      assert.ok(findReusable(context.app.production, hash), `case ${i} repaired`);
    }
    assert.equal(context.app.db.select().from(assets).all().length, 1);
  });

  test("failed renders are recorded but never become assets", async () => {
    context.renderer.failure = "browser crashed";
    await assert.rejects(obtain(), /browser crashed/);
    const instance = context.app.db.select().from(animationInstances).get()!;
    assert.equal(instance.renderStatus, "failed");
    assert.equal(instance.error, "browser crashed");
    assert.equal(context.app.db.select().from(assets).all().length, 0);
    assert.deepEqual(readdirSync(fileOf("library/animations")), []);

    context.renderer.failure = undefined;
    assert.equal((await obtain()).reused, false);
    assert.equal(getAnimation(context.app.db, instance.id).instance.renderStatus, "succeeded");
  });

  test("output that does not match the requested format is not registered", async () => {
    context.renderer.render = async (_spec, destination) => writeFileSync(destination, "not a video");
    await assert.rejects(obtain());
    assert.equal(context.app.db.select().from(assets).all().length, 0);
  });

  test("rejected animations are never reused or silently re-rendered", async () => {
    const { instance } = await obtain();
    assert.equal(instance.reviewStatus, "needs_review");
    reviewAnimation(context.app.db, instance.id, "rejected", "labels overlap");
    await assert.rejects(obtain(), /rejected/);
    assert.equal(context.renderer.calls, 1);
    reviewAnimation(context.app.db, instance.id, "approved");
    assert.equal((await obtain()).reused, true);
  });
});
