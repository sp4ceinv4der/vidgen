// Real Kokoro, Chromium and FFmpeg. The first run downloads the voice model.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createApp } from "../src/app.ts";
import { runTool } from "../src/ffmpeg.ts";
import { ROOT_DIR, toAbsolute } from "../src/paths.ts";
import { probe } from "../src/production/compose.ts";
import { productionResult, startProduction } from "../src/production/pipeline.ts";
import { loadScript } from "../src/production/script.ts";
import { buildPage, STAGE } from "../src/render/page.ts";
import { launchBrowser, PlaywrightSceneRenderer } from "../src/render/renderer.ts";
import { cuesIn, TEMPLATES, type Visual } from "../src/render/templates.ts";
import { fixture, fixtures, stress } from "./fixtures.ts";

process.env.DOCUMENTARY_MODEL_DIR ||= path.join(ROOT_DIR, "documentary-data", "cache", "models");
const shipped = loadScript(path.join(ROOT_DIR, "content", "suez-canal.json"));
const everyVisual: [string, Visual][] = [
  ...fixtures.map((v): [string, Visual] => [`fixture ${v.template}`, v]),
  ...stress.map((v, i): [string, Visual] => [`stress ${i} ${v.template}`, v]),
  ...shipped.scenes.map((s): [string, Visual] => [`scene ${s.id}`, s.visual]),
];

/** Runs in the page: visible text that leaves the frame or collides with other text. */
const LAYOUT_PROBLEMS = `(() => {
  const visible = (e) => {
    for (let n = e; n && n !== document.body; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.visibility === "hidden" || Number(s.opacity) < 0.2) return false;
    }
    return true;
  };
  const boxes = [...document.querySelectorAll("[data-text]")].filter(visible)
    .map((e) => ({ e, r: e.getBoundingClientRect(), t: e.dataset.text.slice(0, 40) })).filter((b) => b.r.width > 1);
  const problems = boxes.filter(({ r }) => r.left < -1 || r.top < -1 || r.right > 1921 || r.bottom > 1081)
    .map((b) => "off the frame: " + b.t);
  for (const b of boxes) if (b.e.scrollWidth > b.e.clientWidth + 2 && b.e.clientWidth > 0) problems.push("spills its box: " + b.t);
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    if (a.e.contains(b.e) || b.e.contains(a.e)) return;
    const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
    const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (x > 4 && y > 4) problems.push("overlap: " + a.t + " / " + b.t);
  }));
  return problems;
})()`;

test("every template and scene lays out cleanly in a real browser", { timeout: 300_000 }, async (t) => {
  assert.equal(fixtures.length, Object.keys(TEMPLATES).length - 1); // all but footage
  const browser = await launchBrowser();
  t.after(() => browser.close());
  for (const [name, visual] of everyVisual) {
    const page = await browser.newPage({ viewport: STAGE });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const cues = Object.fromEntries(cuesIn(visual).map((i) => [i, 1 + i * 4]));
    await page.setContent(buildPage({ visual, cues, frames: 450, fps: 30, ...STAGE }));
    await page.evaluate("document.fonts.ready.then(() => window.ready())");
    for (const seconds of [4.5, 8.5, 14.9]) {
      await page.evaluate(`window.seek(${seconds})`);
      assert.deepEqual(await page.evaluate(LAYOUT_PROBLEMS), [], `${name} at ${seconds}s`);
    }
    assert.deepEqual(errors, [], name);
    await page.close();
  }
});

/** Land is drawn warm (more red than blue), sea cool. */
async function isLand(video: string, raw: string, x: number, y: number) {
  await runTool("ffmpeg", ["-y", "-v", "error", "-sseof", "-0.1", "-i", video, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", raw]);
  const pixels = readFileSync(raw);
  return pixels[(y * 640 + x) * 3]! > pixels[(y * 640 + x) * 3 + 2]!;
}

test("maps draw land and sea the right way round, at both levels of detail", { timeout: 300_000 }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "documentary maps "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const renderer = new PlaywrightSceneRenderer();
  const raw = path.join(dir, "frame.rgb");
  // The camera centre is drawn at stage (1220, 560): pixel (407, 187) of a 640x360 frame.
  const views = [
    { name: "central Africa", center: [20, 5], zoom: 1, detail: "50m", land: true },
    { name: "mid Atlantic", center: [-30, 0], zoom: 1, detail: "50m", land: false },
    { name: "Mediterranean close-up", center: [32.0, 31.9], zoom: 56, detail: "10m", land: false },
    { name: "Nile delta close-up", center: [31.2, 30.8], zoom: 56, detail: "10m", land: true },
  ] as const;
  for (const view of views) {
    const visual: Visual = {
      ...fixture("map"),
      detail: view.detail,
      camera: [{ center: [...view.center], zoom: view.zoom }],
      countries: [],
      routes: [],
      places: [],
      stat: undefined,
    };
    const file = path.join(dir, "map.mp4");
    await renderer.render({ visual, cues: {}, frames: 3, fps: 10, width: 640, height: 360 }, file);
    assert.equal(await isLand(file, raw, 407, 187), view.land, view.name);
  }
});

test("produces a narrated, playable video from a script", { timeout: 600_000 }, async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "documentary e2e "));
  const app = createApp({ dataDir, pollMs: 0 });
  t.after(() => {
    app.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const script = { ...shipped, scenes: shipped.scenes.filter((s) => s.id === "capacity" || s.id === "traffic") };
  const job = startProduction(app.production, script, { width: 640, height: 360, fps: 12 });
  await app.productionWorker.run({ untilIdle: true });

  const render = productionResult(app.production, job.id);
  assert.ok(render, app.queue.get(job.id)!.lastError ?? "not finished");
  const file = toAbsolute(dataDir, render.relativePath);
  const info = await probe(file);
  assert.deepEqual(info.streams.map((s) => s.codec_name).sort(), ["aac", "h264"]);
  const { timeline } = render.config as { timeline: { totalFrames: number; fps: number } };
  assert.ok(Math.abs(Number(info.format.duration) - timeline.totalFrames / timeline.fps) < 0.2);

  // A full decode with no errors means the file plays.
  await runTool("ffmpeg", ["-v", "error", "-xerror", "-i", file, "-f", "null", "-"]);
  const volume = await runTool("ffmpeg", [
    "-v", "error", "-i", file, "-af", "astats=metadata=1,ametadata=print:key=lavfi.astats.Overall.RMS_peak:file=-",
    "-f", "null", "-",
  ]);
  assert.ok(Math.max(...[...volume.matchAll(/RMS_peak=(-?[\d.]+)/g)].map((m) => Number(m[1]))) > -30, "audible");
});
