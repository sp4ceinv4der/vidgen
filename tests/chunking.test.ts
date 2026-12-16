// Segmented composition, recovery and safeguards. Speech and animation are stand-ins; FFmpeg is real.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { renders } from "../src/db/schema.ts";
import { runTool } from "../src/ffmpeg.ts";
import { toAbsolute } from "../src/paths.ts";
import { productionResult, productionStatus, queueSceneRenders, SEGMENT_JOB, startProduction } from "../src/production/pipeline.ts";
import { withTimeLimit } from "../src/production/resources.ts";
import { scriptSchema, type Script } from "../src/production/script.ts";
import type { Timeline } from "../src/production/timeline.ts";
import type { SceneRenderSpec } from "../src/render/page.ts";
import { ColourRenderer, destroy, OUTPUT, testApp } from "./helpers.ts";

/** Moving pictures with a frame counter, so a missing or repeated frame shows up. */
class MovingRenderer extends ColourRenderer {
  protected override source(spec: SceneRenderSpec): string {
    const hue = createHash("sha256").update(JSON.stringify(spec.visual)).digest().readUInt8(0);
    return `testsrc2=s=${spec.width}x${spec.height}:r=${spec.fps},hue=h=${hue}`;
  }
}

const TRANSITIONS = ["fade", "dip", "wipe"] as const;

function longScript(count: number, changed?: number): Script {
  return scriptSchema.parse({
    slug: "long",
    title: "Long",
    topic: "Testing",
    voice: { id: "af_heart" },
    sources: [{ title: "Test", url: "https://example.com", accessedOn: "2026-01-01" }],
    scenes: Array.from({ length: count }, (_, i) => ({
      id: `scene-${i}`,
      title: `Scene ${i}`,
      narration: [`This is the narration of scene number ${i}.`],
      transition: TRANSITIONS[i % 3],
      visual: { template: "title", title: i === changed ? "Changed" : `Title ${i}` },
    })),
  });
}

let context: ReturnType<typeof testApp>;
beforeEach(() => (context = testApp(undefined, new MovingRenderer())));
afterEach(() => destroy(context));

const absolute = (relativePath: string) => toAbsolute(context.dataDir, relativePath);

async function produce(script: Script, concurrency = 1, output = OUTPUT) {
  const job = startProduction(context.app.production, script, output);
  await context.app.runProduction({ concurrency });
  return { job: context.app.queue.get(job.id)!, render: productionResult(context.app.production, job.id) };
}

interface Config {
  timeline: Timeline;
  clips: string[];
}

function segmentFiles(projectId: string) {
  const folder = absolute(`projects/${projectId}/renders/segments`);
  return new Map(readdirSync(folder).map((name) => [name, statSync(path.join(folder, name)).mtimeMs]));
}

/** The previous way of composing: every clip in one filter graph, encoded in one pass. */
async function singlePass(script: Script, { timeline, clips }: Config, destination: string) {
  const { fps, scenes, totalFrames, transitionFrames } = timeline;
  const names = { fade: "fade", dip: "fadeblack", wipe: "smoothleft", lay: "slideup" };
  const filters = clips.map((_, i) => `[${i}:v]fps=${fps},settb=AVTB[c${i}]`);
  let video = "c0";
  for (let i = 1; i < clips.length; i++) {
    const transition = names[script.scenes[i]!.transition];
    filters.push(
      `[${video}][c${i}]xfade=transition=${transition}:duration=${transitionFrames / fps}:offset=${scenes[i]!.startFrame / fps}[x${i}]`,
    );
    video = `x${i}`;
  }
  filters.push(`[${video}]fade=t=in:st=0:d=0.5,fade=t=out:st=${totalFrames / fps - 1.5}:d=1.5,format=yuv420p[v]`);
  await runTool("ffmpeg", [
    "-y", "-v", "error", ...clips.flatMap((file) => ["-i", absolute(file)]),
    "-filter_complex", filters.join(";"), "-map", "[v]",
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", destination,
  ]);
}

/** PSNR of every frame pair; identical pictures score high, a one-frame slip does not. */
async function compare(a: string, b: string, skip = 0) {
  const graph = `[0:v]settb=AVTB,setpts=N/(${OUTPUT.fps}*TB)[a];[1:v]trim=start_frame=${skip},settb=AVTB,setpts=N/(${OUTPUT.fps}*TB)[b];[a][b]psnr=stats_file=-:shortest=1`;
  const output = await runTool("ffmpeg", ["-v", "error", "-i", a, "-i", b, "-lavfi", graph, "-f", "null", "-"]);
  return [...output.matchAll(/psnr_avg:(inf|[\d.]+)/g)].map((m) => (m[1] === "inf" ? 100 : Number(m[1])));
}

async function frameTimes(file: string) {
  const output = await runTool("ffprobe", [
    "-v", "error", "-select_streams", "v", "-show_entries", "frame=best_effort_timestamp_time", "-of", "csv=p=0", file,
  ]);
  return output.trim().split(/\r?\n/).map((line) => Number.parseFloat(line));
}

async function speechOnsets(file: string) {
  // silencedetect reports on stderr; print its metadata to stdout instead.
  const output = await runTool("ffmpeg", [
    "-v", "error", "-i", file, "-af", "silencedetect=noise=-40dB:d=0.2,ametadata=print:file=-", "-vn", "-f", "null", "-",
  ]);
  return [...output.matchAll(/silence_end=([\d.]+)/g)].map((m) => Number(m[1]));
}

function assertContinuous(times: number[], timeline: Timeline) {
  assert.equal(times.length, timeline.totalFrames);
  // ffprobe prints microseconds; anything beyond that is drift.
  times.forEach((time, i) => assert.ok(Math.abs(time - i / timeline.fps) < 0.00001, `frame ${i} is at ${time}s`));
}

describe("segmented composition", () => {
  test("matches a single-pass render frame for frame, with every transition", async () => {
    const script = longScript(7);
    const { render } = await produce(script);
    const config = render!.config as Config;
    const file = absolute(render!.relativePath);
    const reference = path.join(context.dataDir, "reference.mp4");
    await singlePass(script, config, reference);

    const scores = await compare(file, reference);
    assert.equal(scores.length, config.timeline.totalFrames);
    const worst = Math.min(...scores);
    assert.ok(worst > 35, `worst frame ${scores.indexOf(worst)} scores ${worst} dB`);
    // The measure is sensitive enough to notice a slip of one frame.
    assert.ok(Math.min(...(await compare(file, reference, 1))) < 30);
  });

  test("a long video is continuous and its narration stays in place", { timeout: 300_000 }, async () => {
    // 30 fps: frame times are not round numbers, so rounding errors would show.
    const { render } = await produce(longScript(90), 3, { ...OUTPUT, fps: 30 });
    const { timeline } = render!.config as Config;
    const file = absolute(render!.relativePath);
    assertContinuous(await frameTimes(file), timeline);
    await runTool("ffmpeg", ["-v", "error", "-xerror", "-i", file, "-f", "null", "-"]);

    const onsets = await speechOnsets(file);
    assert.equal(onsets.length, 90);
    onsets.forEach((onset, i) => {
      const expected = timeline.scenes[i]!.narrationFrame / timeline.fps;
      assert.ok(Math.abs(onset - expected) < 0.06, `scene ${i} speaks at ${onset}s, planned ${expected}s`);
    });
    assert.equal(segmentFiles(render!.projectId).size, 90);
    const leftovers = readdirSync(path.dirname(file)).filter((name) => name.endsWith(".part"));
    assert.deepEqual(leftovers, []);
  });

  test("changing one scene re-encodes only its segment and the next", async () => {
    const first = await produce(longScript(6));
    const before = segmentFiles(first.render!.projectId);
    const rendered = context.renderer.calls;
    const second = await produce(longScript(6, 3));
    assert.notEqual(second.render!.relativePath, first.render!.relativePath);
    const after = segmentFiles(second.render!.projectId);
    assert.equal(context.renderer.calls, rendered + 1);
    assert.equal(after.size, 6, "superseded segments are removed");
    const kept = [...after].filter(([name, time]) => before.get(name) === time);
    assert.equal(kept.length, 4);
  });
});

describe("recovery", () => {
  test("resumes after a crash in the middle of encoding segments", async () => {
    const script = longScript(5);
    const job = startProduction(context.app.production, script, OUTPUT);
    const projectId = (job.payload as { projectId: string }).projectId;
    const done = () => productionStatus(context.app.production, script, OUTPUT)!.segments;
    while (done() < 2) await context.app.productionWorker.runOnce();
    // A worker takes a job, writes part of a file and dies without reporting back.
    const crashed = context.app.queue.claim("dead-worker", -1, [SEGMENT_JOB])!;
    assert.ok(crashed);
    const partial = absolute(`projects/${projectId}/renders/segments/half-written.mp4.part`);
    writeFileSync(partial, "half");
    utimesSync(partial, new Date(0), new Date(0));
    const before = segmentFiles(projectId);
    before.delete(path.basename(partial));
    context.app.close();

    context = testApp(context.dataDir, new MovingRenderer());
    const status = productionStatus(context.app.production, script, OUTPUT)!;
    assert.deepEqual([status.narrated, status.rendered, status.segments, status.video], [5, 5, 2, undefined]);
    const { render } = await produce(script);
    assert.ok(render);
    assert.equal(context.tts.calls, 0);
    assert.equal(context.renderer.calls, 0);
    assert.ok(!existsSync(partial), "the partial file was removed");
    const after = segmentFiles(projectId);
    for (const [name, time] of before) assert.equal(after.get(name), time, "finished segments are not redone");
    assert.equal(context.app.db.select().from(renders).all().length, 1);
  });

  test("a job repeated after its output was saved does not redo the work", async () => {
    const script = longScript(3);
    const { render } = await produce(script);
    const before = segmentFiles(render!.projectId);
    // As after a crash between saving the result and marking the job done.
    for (const job of context.app.queue.list()) context.app.queue.reopen(job.id);
    const calls = [context.tts.calls, context.renderer.calls];
    const rendered = statSync(absolute(render!.relativePath)).mtimeMs;
    await context.app.runProduction({ concurrency: 1 });
    assert.deepEqual([context.tts.calls, context.renderer.calls], calls);
    assert.deepEqual(segmentFiles(render!.projectId), before);
    assert.equal(statSync(absolute(render!.relativePath)).mtimeMs, rendered);
    assert.ok(context.app.queue.list().every((job) => job.status === "succeeded"));
  });

  test("a failed segment can be retried without repeating the others", async () => {
    const script = longScript(4);
    const first = await produce(script);
    const { projectId, relativePath } = first.render!;
    const folder = absolute(`projects/${projectId}/renders/segments`);
    const [victim] = readdirSync(folder).sort();
    const others = segmentFiles(projectId);
    others.delete(victim!);
    // A folder where the file belongs makes that one segment fail.
    rmSync(path.join(folder, victim!));
    mkdirSync(path.join(folder, victim!));
    rmSync(absolute(relativePath));

    const failed = await produce(script);
    assert.equal(failed.job.status, "failed");
    const status = productionStatus(context.app.production, script, OUTPUT)!;
    assert.equal(status.segments, 3);
    assert.equal(status.failed.length, 1);
    assert.equal(status.failed[0]!.type, SEGMENT_JOB);

    rmSync(path.join(folder, victim!), { recursive: true });
    assert.ok((await produce(script)).render);
    const after = segmentFiles(projectId);
    for (const [name, time] of others) assert.equal(after.get(name), time);
  });

  test("cancelling a production stops its steps, and running it again finishes", async () => {
    const script = longScript(4);
    const job = startProduction(context.app.production, script, OUTPUT);
    while (context.renderer.calls < 1) await context.app.productionWorker.runOnce();
    context.app.queue.cancel(job.id);
    await context.app.runProduction({ concurrency: 2 });
    assert.equal(context.app.queue.get(job.id)!.status, "cancelled");
    assert.equal(context.renderer.calls, 1);
    assert.equal(context.app.db.select().from(renders).all().length, 0);

    const again = await produce(script, 2);
    assert.ok(again.render, again.job.lastError ?? "");
    assert.equal(context.renderer.calls, 4);
  });

  test("identical scenes are rendered once, and scenes render in parallel", async (t) => {
    process.env.DOCUMENTARY_MIN_FREE_MEMORY_GB = "0";
    t.after(() => delete process.env.DOCUMENTARY_MIN_FREE_MEMORY_GB);
    const script = longScript(8);
    script.scenes[2] = { ...script.scenes[1]!, id: "twin" };
    let running = 0;
    let most = 0;
    const render = context.renderer.render.bind(context.renderer);
    context.renderer.render = async (spec, destination) => {
      most = Math.max(most, ++running);
      await render(spec, destination);
      running--;
    };
    const result = await produce(script, 3);
    assert.ok(result.render, result.job.lastError ?? "");
    assert.equal(context.renderer.calls, 7);
    assert.ok(most > 1 && most <= 3, `${most} renders at once`);
  });

  test("scenes queued on their own, as the editor does, keep rendering in parallel", async (t) => {
    process.env.DOCUMENTARY_MIN_FREE_MEMORY_GB = "0";
    t.after(() => delete process.env.DOCUMENTARY_MIN_FREE_MEMORY_GB);
    const script = longScript(9);
    const { render: first } = await produce(script);
    assert.ok(first);
    const changed = { ...script, scenes: script.scenes.map((s) => ({ ...s, visual: { template: "title" as const, title: `New ${s.id}` } })) };
    const queued = await queueSceneRenders(context.app.production, first.projectId, changed, OUTPUT);
    assert.equal(queued.filter((q) => q.queued).length, 9);
    // Counted only once the first wave is done: the pool used to stop after one job each.
    let running = 0, done = 0, most = 0;
    const render = context.renderer.render.bind(context.renderer);
    context.renderer.render = async (spec, destination) => {
      running++;
      if (done >= 3) most = Math.max(most, running);
      await render(spec, destination);
      running--;
      done++;
    };
    await context.app.runProduction({ concurrency: 3 });
    assert.equal(done, 9);
    assert.ok(context.app.queue.list().every((job) => job.status === "succeeded"));
    assert.ok(most > 1 && most <= 3, `${most} renders at once after the first wave`);
  });
});

describe("safeguards", () => {
  test("stops with an explanation when the disk is nearly full", async (t) => {
    process.env.DOCUMENTARY_MIN_FREE_GB = "1000000";
    t.after(() => delete process.env.DOCUMENTARY_MIN_FREE_GB);
    const { job } = await produce(longScript(2));
    assert.equal(job.status, "failed");
    assert.match(job.lastError!, /Not enough disk space/);
    assert.equal(context.tts.calls, 0);
  });

  test("abandons a render that exceeds its time limit", async () => {
    let signal: AbortSignal | undefined;
    const stuck = withTimeLimit(
      { fingerprint: () => "x", render: (_spec, _destination, s) => new Promise(() => (signal = s)) },
      () => 50,
    );
    await assert.rejects(stuck.render({ frames: 3 } as SceneRenderSpec, "unused"), /Render timed out/);
    assert.ok(signal!.aborted);
  });

  test("kills FFmpeg on timeout or cancellation and reports why", async () => {
    const endless = ["-v", "error", "-re", "-f", "lavfi", "-i", "testsrc2", "-f", "null", "-"];
    await assert.rejects(runTool("ffmpeg", endless, undefined, 300.5), /ffmpeg timed out/);
    await assert.rejects(runTool("ffmpeg", endless, AbortSignal.timeout(300)), /ffmpeg was cancelled/);
    await assert.rejects(runTool("ffmpeg", ["-v", "error", "-i", "nowhere.mp4", "-f", "null", "-"]), /nowhere\.mp4/);
  });
});
