// Long-form stress test with the real voice, browser and FFmpeg. Not part of `npm test`.
//
//   npm run stress                          25 minutes at 1080p, killed twice and resumed
//   npm run stress -- --scenes 12 --width 640 --height 360 --fps 15      a quick pass
//
// All content is synthetic. Works in documentary-data/stress, which it empties first.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { runTool } from "../../src/ffmpeg.ts";
import { ROOT_DIR } from "../../src/paths.ts";
import { countFrames } from "../../src/production/compose.ts";
import { scriptSchema } from "../../src/production/script.ts";
import type { Timeline } from "../../src/production/timeline.ts";

const { values } = parseArgs({
  options: {
    scenes: { type: "string", default: "130" },
    width: { type: "string", default: "1920" },
    height: { type: "string", default: "1080" },
    fps: { type: "string", default: "30" },
    concurrency: { type: "string" },
    "no-interrupt": { type: "boolean", default: false },
  },
});
const count = Number(values.scenes);
const fps = Number(values.fps);
const dataDir = path.join(ROOT_DIR, "documentary-data", "stress");
const env = {
  ...process.env,
  DOCUMENTARY_DATA_DIR: dataDir,
  DOCUMENTARY_MODEL_DIR: process.env.DOCUMENTARY_MODEL_DIR || path.join(ROOT_DIR, "documentary-data", "cache", "models"),
};

// ---- A synthetic script that uses every template, with different content in each scene.

const picture = (name: string) => ({ file: `content/images/suez/${name}.jpg`, credit: "Stress test picture" });
const PICTURES = ["port-said", "kantara", "opening-1869", "canal-chart", "lesseps"];
const PLACES = ["harbour", "valley", "railway", "river", "market", "desert", "island", "mountain pass"];
const VERBS = ["changed", "shaped", "slowed", "opened", "divided", "connected"];

function visual(i: number): object {
  const n = i + 1;
  const image = picture(PICTURES[i % PICTURES.length]!);
  const kicker = `Part ${n}`;
  const heading = `Chapter ${n}: the ${PLACES[i % PLACES.length]}`;
  switch (i % 11) {
    case 0:
      return { template: "title", kicker, title: heading, image };
    case 1:
      return {
        template: "map",
        kicker,
        heading,
        camera: [{ center: [(i * 7) % 60, 5], zoom: 1 }, { center: [(i * 7) % 60, 20], zoom: 1.5, cue: 1 }],
        routes: [{ label: "Crossing", tone: "signal", cue: 0, ship: true, points: [[-40, 25], [-25, 5], [-5, -20]] }],
        places: [{ label: "Station", at: [(i * 7) % 60, 10], cue: 1 }],
        stat: { value: 100 + n, unit: "km", label: "an invented distance", cue: 2 },
      };
    case 2:
      return { template: "photo", slides: [{ image, layout: "print", year: `${1800 + n}`, caption: heading, kicker }] };
    case 3:
      return {
        template: "timeline",
        heading,
        from: 1900,
        to: 1960,
        events: [0, 1, 2].map((cue) => ({ year: 1905 + cue * 15 + (i % 5), title: `Step ${cue + 1}`, label: "Something happened.", cue })),
      };
    case 4:
      return { template: "bars", heading, unit: "units", bars: [0, 1, 2].map((cue) => ({ label: `Group ${cue + 1}`, value: (n * (cue + 2)) % 97 + 3, cue })) };
    case 5:
      return { template: "compare", heading, unit: "per day", sides: [{ label: "Before", value: 10 + (i % 40), cue: 0 }, { label: "After", value: 60 + (i % 60), cue: 1 }] };
    case 6:
      return { template: "counter", kicker, value: 1000 + n * 37, label: "things counted", perIcon: 50, iconLabel: "Each icon = 50", cue: 0 };
    case 7:
      return { template: "section", heading, lockLabel: "With steps", levelLabel: "Level", startLabel: "West", endLabel: "East", cue: 1, note: "Schematic" };
    case 8:
      return { template: "kinetic", kicker, lines: [{ text: `Then the ${PLACES[i % PLACES.length]} ${VERBS[i % VERBS.length]} everything.`, highlight: "everything." }], motif: "none" };
    case 9:
      return { template: "statement", kicker, headline: heading, figure: { value: `${n}`, label: "invented", cue: 1 }, details: [{ text: "A supporting point", cue: 0 }, { text: "And another", cue: 2 }] };
    default:
      // A close-up on detailed coastlines, the most expensive thing to draw.
      return {
        template: "map",
        detail: "10m",
        kicker,
        heading,
        camera: [{ center: [32.4, 30.6], zoom: 20 + (i % 7) }, { center: [32.4, 30.2], zoom: 40, cue: 1 }],
        places: [{ label: "Point", at: [32.55, 30.0], cue: 0 }],
      };
  }
}

const sentences = (i: number) => [
  `This is part ${i + 1} of a test about a ${PLACES[i % PLACES.length]}.`,
  `Over many years it ${VERBS[i % VERBS.length]} the way people moved and traded.`,
  `Nothing here is a real fact, because it only exercises the production system.`,
];

const scenes = Array.from({ length: count }, (_, i) => {
  // Every 25th scene repeats an earlier one exactly, which must be rendered only once.
  const source = i > 20 && i % 25 === 0 ? i - 22 : i;
  return {
    id: `scene-${i + 1}`,
    title: `Scene ${i + 1}`,
    narration: sentences(source),
    transition: (["fade", "fade", "dip", "fade", "wipe"] as const)[i % 5],
    visual: visual(source),
  };
});
const script = scriptSchema.parse({
  slug: "stress-long-form",
  title: "Long-form stress test",
  topic: "Testing",
  voice: { id: "af_heart" },
  sources: [{ title: "Synthetic content", url: "https://example.com", accessedOn: "2026-12-07" }],
  scenes,
});

rmSync(dataDir, { recursive: true, force: true, maxRetries: 10 });
const scriptFile = path.join(ROOT_DIR, "documentary-data", "stress-script.json");
mkdirSync(path.dirname(scriptFile), { recursive: true });
writeFileSync(scriptFile, JSON.stringify(script, null, 2));

// ---- Run the real CLI, killing it where asked.

const output = ["--width", values.width, "--height", values.height, "--fps", values.fps];
const parallel = values.concurrency ? ["--concurrency", values.concurrency] : [];
let lowestFree = os.freemem();
const sampler = setInterval(() => (lowestFree = Math.min(lowestFree, os.freemem())), 2_000);
const started = Date.now();
const elapsed = () => `${((Date.now() - started) / 60_000).toFixed(1)} min`;

/** Resolves with the CLI's output. With `killAt`, kills the process after that many matching lines. */
function cli(args: string[], killAt?: { prefix: string; lines: number }): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT_DIR, "src", "cli.ts"), ...args], { env });
    let text = "";
    let seen = 0;
    let pending = "";
    let killed = false;
    child.stdout.on("data", (chunk) => {
      text += chunk;
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop()!;
      for (const line of lines) {
        if (args[0] === "produce" && /to render|to encode|^composed|^narrated scene-\d*0:/.test(line)) {
          console.log(`  [${elapsed()}] ${line.trim()}`);
        }
        if (killAt && line.startsWith(killAt.prefix) && ++seen === killAt.lines) {
          killed = true;
          child.kill("SIGKILL");
        }
      }
    });
    child.stderr.on("data", (chunk) => (text += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (killAt && !killed) reject(new Error(`Finished before it could be killed:\n${text.slice(-2000)}`));
      else if (!killed && code !== 0) reject(new Error(text.slice(-2000)));
      else resolve(text);
    });
  });
}

/** Every rendered clip and segment with the time it was written. */
function finished(): Map<string, number> {
  const found = new Map<string, number>();
  const visit = (folder: string) => {
    if (!existsSync(folder)) return;
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.name.endsWith(".mp4")) found.set(full, statSync(full).mtimeMs);
    }
  };
  visit(path.join(dataDir, "library"));
  visit(path.join(dataDir, "projects"));
  return found;
}

const produce = ["produce", scriptFile, ...output, ...parallel];
const kept: Map<string, number>[] = [];
console.log(`${count} scenes at ${values.width}x${values.height}@${fps}`);

if (!values["no-interrupt"]) {
  const third = Math.max(1, Math.floor(count / 3));
  for (const killAt of [{ prefix: "rendered ", lines: third }, { prefix: "segment ", lines: third }]) {
    await cli(produce, killAt);
    kept.push(finished());
    const status = await cli(["status", scriptFile, ...output]);
    console.log(`  [${elapsed()}] killed after ${killAt.lines} "${killAt.prefix.trim()}" lines; status:`);
    console.log(status.split("\n").filter((l) => /^(narration|animations|segments|video)/.test(l)).map((l) => `      ${l}`).join("\n"));
  }
}
const result = await cli(produce);
const total = elapsed();
clearInterval(sampler);

// ---- Verify.

const video = /^video\s+(.+)$/m.exec(result)![1]!.trim();
for (const before of kept) {
  const after = finished();
  for (const [file, time] of before) assert.equal(after.get(file), time, `redone or lost after a kill: ${file}`);
}

const projectDir = path.dirname(path.dirname(video));
const timeline = JSON.parse(readFileSync(path.join(projectDir, "manifests", "timeline.json"), "utf8")) as Timeline;
const seconds = timeline.totalFrames / fps;
assert.equal(await countFrames(video), timeline.totalFrames);

const times = (
  await runTool("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "frame=best_effort_timestamp_time", "-of", "csv=p=0", video], undefined, 30 * 60_000)
).trim().split(/\r?\n/).map((line) => Number.parseFloat(line));
assert.equal(times.length, timeline.totalFrames);
const worstFrameError = times.reduce((worst, time, i) => Math.max(worst, Math.abs(time - i / fps)), 0);
assert.ok(worstFrameError < 0.00001, `a frame is ${worstFrameError}s off`);

await runTool("ffmpeg", ["-v", "error", "-xerror", "-i", video, "-f", "null", "-"], undefined, 30 * 60_000);

// Every sentence is heard where the subtitles (planned from measured audio) say.
const heard = [
  ...(await runTool("ffmpeg", ["-v", "error", "-i", video, "-vn", "-af", "silencedetect=noise=-40dB:d=0.12,ametadata=print:file=-", "-f", "null", "-"], undefined, 30 * 60_000))
    .matchAll(/silence_end=([\d.]+)/g),
].map((m) => Number(m[1]));
const planned = [...readFileSync(video.replace(/mp4$/, "srt"), "utf8").matchAll(/(\d\d):(\d\d):(\d\d),(\d\d\d) -->/g)].map(
  ([, h, m, s, ms]) => Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000,
);
assert.equal(planned.length, count * 3);
const offsets = planned.map((start) => heard.reduce((best, t) => (Math.abs(t - start) < Math.abs(best) ? t - start : best), Infinity));
const [earliest, latest] = [Math.min(...offsets), Math.max(...offsets)];
assert.ok(earliest > -0.05 && latest < 0.1, `speech is off by ${earliest}s to ${latest}s`);
const half = Math.floor(offsets.length / 2);
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
const drift = mean(offsets.slice(half)) - mean(offsets.slice(0, half));
assert.ok(Math.abs(drift) < 0.005, `audio drifts by ${drift}s`);

const log = readFileSync(path.join(projectDir, "reports", "production.log"), "utf8");
const renderLines = [...log.matchAll(/ rendered \S+: (\d+) frames in (\d+)ms/g)];
const bytes = (folder: string): number =>
  readdirSync(folder, { withFileTypes: true }).reduce((sum, e) => {
    const full = path.join(folder, e.name);
    return sum + (e.isDirectory() ? bytes(full) : statSync(full).size);
  }, 0);

const report = {
  scenes: count,
  output: `${values.width}x${values.height}@${fps}`,
  videoMinutes: +(seconds / 60).toFixed(2),
  wallClock: total,
  interrupted: !values["no-interrupt"],
  animationsRendered: renderLines.length,
  secondsOfRenderWork: Math.round(renderLines.reduce((sum, m) => sum + Number(m[2]), 0) / 1000),
  worstFrameTimeErrorSeconds: worstFrameError,
  speechOffsetSeconds: [+earliest.toFixed(3), +latest.toFixed(3)],
  audioDriftSeconds: +drift.toFixed(4),
  dataDirGB: +(bytes(dataDir) / 2 ** 30).toFixed(2),
  videoGB: +(statSync(video).size / 2 ** 30).toFixed(2),
  lowestFreeMemoryGB: +(lowestFree / 2 ** 30).toFixed(1),
  video,
};
writeFileSync(path.join(dataDir, "stress-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
console.log(result.split("\n").filter((l) => /^(took|resources)/.test(l)).join("\n"));
