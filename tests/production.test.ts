import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { animationUsages, assets, renders, scenes } from "../src/db/schema.ts";
import { getAnimation, listAnimations, reviewAnimation } from "../src/library/animations.ts";
import { ROOT_DIR, toAbsolute } from "../src/paths.ts";
import { productionResult, startProduction } from "../src/production/pipeline.ts";
import { loadScript, scriptSchema } from "../src/production/script.ts";
import { buildTimeline, toSrt } from "../src/production/timeline.ts";
import { requestVideo } from "../src/services/generation.ts";
import { destroy, OUTPUT, testApp, testScript } from "./helpers.ts";

let context: ReturnType<typeof testApp>;
beforeEach(() => (context = testApp()));
afterEach(() => destroy(context));

async function produce(script = testScript("alpha")) {
  const job = startProduction(context.app.production, script, OUTPUT);
  await context.app.productionWorker.run({ untilIdle: true });
  return { job: context.app.queue.get(job.id)!, render: productionResult(context.app.production, job.id) };
}

describe("script and timeline", () => {
  test("the shipped script is valid", () => {
    assert.equal(loadScript(path.join(ROOT_DIR, "content", "suez-canal.json")).slug, "suez-canal");
  });

  test("rejects a cue with no matching sentence", () => {
    const script = structuredClone(testScript("alpha"));
    script.scenes[1]!.narration.pop();
    assert.throws(() => scriptSchema.parse(script), /cue 1 has no matching narration sentence/);
  });

  test("follows measured audio and never overlaps narration", () => {
    const sentence = (start: number, end: number) => ({ text: "x", start, end });
    const audio = [
      { id: "a", audioSeconds: 3.21, sentences: [sentence(0, 3.21)], leadSeconds: 0 },
      { id: "b", audioSeconds: 5, sentences: [sentence(0, 2), sentence(2.3, 5)] },
    ];
    const timeline = buildTimeline(audio, 30);
    const [a, b] = timeline.scenes;
    assert.equal(b!.startFrame, a!.frames - timeline.transitionFrames);
    assert.ok(a!.narrationFrame >= timeline.transitionFrames);
    assert.ok(a!.narrationFrame + 3.21 * 30 <= b!.narrationFrame);
    assert.equal(timeline.totalFrames, b!.startFrame + b!.frames);
    assert.ok(Math.abs(b!.cues[1]! - (0.8 + 2.3)) < 1e-9);
    assert.match(toSrt(timeline, audio), /^1\n00:00:00,600 --> 00:00:03,810\n/);
  });
});

describe("production", () => {
  test("produces a video and records files, metadata and logs", async () => {
    const { job, render } = await produce();
    assert.equal(job.status, "succeeded", job.lastError ?? "");
    const file = toAbsolute(context.dataDir, render!.relativePath);
    assert.ok(existsSync(file));
    assert.ok(existsSync(file.replace(/mp4$/, "srt")));
    assert.equal(context.app.db.select().from(scenes).all().length, 2);
    // Two narrations, two animations and two video segments.
    assert.equal(context.app.db.select().from(assets).all().length, 6);
    const log = readFileSync(
      toAbsolute(context.dataDir, `projects/${render!.projectId}/reports/production.log`),
      "utf8",
    );
    assert.match(log, /narrated chart[\s\S]*rendered chart[\s\S]*composed/);
  });

  test("running an unchanged script again does no work", async () => {
    await produce();
    const { tts, renderer, app } = context;
    const calls = [tts.calls, renderer.calls];
    const { render } = await produce();
    assert.ok(render);
    assert.deepEqual([tts.calls, renderer.calls], calls);
    assert.equal(app.db.select().from(renders).all().length, 1);
  });

  test("changing one scene regenerates only what depends on it", async () => {
    await produce();
    const calls = [context.tts.calls, context.renderer.calls];
    await produce(testScript("alpha", [49, 120]));
    assert.deepEqual([context.tts.calls, context.renderer.calls], [calls[0], calls[1]! + 1]);
  });

  test("resumes after an interruption without repeating finished steps", async () => {
    const job = startProduction(context.app.production, testScript("alpha"), OUTPUT);
    // Stop as soon as both scenes are narrated. The number of steps varies: a re-queued
    // orchestrator can tie with a narration job on time and run first.
    for (let i = 0; i < 10 && context.tts.calls < 3; i++) await context.app.productionWorker.runOnce();
    assert.equal(context.tts.calls, 3);
    context.app.close();

    context = testApp(context.dataDir);
    await context.app.productionWorker.run({ untilIdle: true });
    assert.equal(context.tts.calls, 0);
    assert.equal(context.renderer.calls, 2);
    assert.ok(productionResult(context.app.production, job.id));
  });

  test("recreates a file deleted after its job succeeded", async () => {
    const { render } = await produce();
    rmSync(toAbsolute(context.dataDir, render!.relativePath));
    const again = await produce();
    assert.ok(existsSync(toAbsolute(context.dataDir, again.render!.relativePath)));
  });

  test("a failed render fails the production, and running again recovers", async () => {
    context.renderer.failure = "no browser";
    const failed = await produce();
    assert.equal(failed.job.status, "failed");
    assert.match(failed.job.lastError!, /no browser/);
    assert.equal(context.app.db.select().from(renders).all().length, 0);

    context.renderer.failure = undefined;
    // The step has used its attempts; asking again retries it.
    assert.ok((await produce()).render);
  });

  test("a second project reuses identical animations and both usages are tracked", async () => {
    await produce(testScript("alpha"));
    const rendered = context.renderer.calls;
    const second = await produce(testScript("beta"));
    assert.ok(second.render);
    assert.equal(context.renderer.calls, rendered);

    const animations = listAnimations(context.app.db);
    assert.equal(animations.length, 2);
    for (const animation of animations) assert.equal(getAnimation(context.app.db, animation.id).usages.length, 2);
    assert.equal(context.app.db.select().from(animationUsages).all().length, 4);
  });

  test("a rejected animation stops production until it is approved or changed", async () => {
    await produce();
    const [animation] = listAnimations(context.app.db, { templateId: "bars" });
    reviewAnimation(context.app.db, animation!.id, "rejected");
    const blocked = await produce(testScript("beta"));
    assert.equal(blocked.job.status, "failed");
    assert.match(blocked.job.lastError!, /was rejected/);

    assert.ok((await produce(testScript("beta", [1, 2]))).render, "changed data renders afresh");
    reviewAnimation(context.app.db, animation!.id, "approved");
    assert.ok((await produce(testScript("beta"))).render);
  });

  test("never touches paid video generation jobs", async (t) => {
    await produce();
    const provider = context.app.registry.get("fake");
    const submit = t.mock.method(provider, "generate");
    const projectId = context.app.db.select().from(renders).get()!.projectId;
    const { job } = await requestVideo(context.app, projectId, {
      prompt: "x",
      durationSeconds: 1,
      resolution: "720p",
      aspectRatio: "16:9",
    });
    await produce(testScript("beta"));
    assert.equal(submit.mock.callCount(), 0);
    assert.equal(context.app.queue.get(job.id)!.status, "queued");
  });
});
