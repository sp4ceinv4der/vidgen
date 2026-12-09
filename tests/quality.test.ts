// The quality report, description, music mix and shared clip style. No FFmpeg needed.
import { sameShot, shotOf } from "../src/planning/shots.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { clipRequest } from "../src/planning/clips.ts";
import { muxArgs } from "../src/production/compose.ts";
import { production } from "../src/production/config.ts";
import { describeVideo } from "../src/production/publish.ts";
import { parseLoudness, reviewProduction, STAND_IN_TAG } from "../src/production/quality.ts";
import { scriptSchema } from "../src/production/script.ts";
import { buildTimeline } from "../src/production/timeline.ts";

const scene = (id: string, chapter: string, line: string, tags: string[] = []) => ({
  id,
  title: id,
  chapter,
  narration: [line],
  tags,
  visual: { template: "kinetic", lines: [{ text: id }] },
});

const script = scriptSchema.parse({
  slug: "canals",
  title: "Canals",
  topic: "Canals",
  summary: "How canals changed trade.",
  voice: { id: "af_heart" },
  sources: [{ title: "A source", url: "https://example.com", accessedOn: "2026-01-01" }],
  unverified: ["A claim nobody checked."],
  music: { source: `media/${"a".repeat(64)}.mp3`, credit: "Ann, CC BY 4.0" },
  scenes: [
    scene("one", "Start", "In this video we look at canals."),
    scene("two", "Middle", "The second thing happened a while later on.", [STAND_IN_TAG]),
    scene("three", "End", "The third thing happened after that one."),
  ],
});
const audio = [4, 40, 4].map((audioSeconds, i) => ({
  id: script.scenes[i]!.id,
  audioSeconds,
  sentences: [{ text: script.scenes[i]!.narration[0]!, start: 0, end: audioSeconds }],
}));

test("reports what the owner should look at before publishing", () => {
  const findings = reviewProduction(script, audio, { width: 640, height: 360, fps: 15 }, { loudness: -22, peak: 0.4 });
  const report = findings.map((f) => `${f.level} ${f.message}`).join("\n");
  for (const expected of [
    /note A preview at 640x360/,
    /warning Loudness is -22\.0 LUFS/,
    /error The sound peaks at 0\.4 dB/,
    /longer than .*two \(40s\)/,
    /standing in for missing footage: two/,
    /same animation three times running.*three/,
    /A claim nobody checked/,
    /Generic opening/,
    /words a minute/,
  ]) {
    assert.match(report, expected);
  }
  assert.match(reviewProduction(script, audio, { width: 1920, height: 1080, fps: 30 }, {})[0]!.message, /could not be measured/);
  assert.deepEqual(parseLoudness('noise {\n "input_i" : "-16.20",\n "input_tp" : "-1.40"\n}'), { loudness: -16.2, peak: -1.4 });
});

test("describes the video with chapters at their real times, sources and credits", () => {
  const text = describeVideo(script, buildTimeline(audio, 30));
  assert.match(text, /Chapters\n0:00 Start\n0:\d\d Middle\n0:\d\d End/);
  assert.match(text, /- A source: https:\/\/example\.com/);
  assert.match(text, /- Music: Ann, CC BY 4\.0/);
  assert.match(text, /synthetic voice/);
  assert.doesNotMatch(text, /AI-generated/);
});

test("mixes music quietly under the narration, and leaves videos without it as they were", () => {
  const timeline = { totalFrames: 300, fps: 30 };
  const plain = muxArgs(timeline, "list", "voice.wav", "out.mp4");
  assert.ok(!plain.includes("-filter_complex") && plain.includes("1:a"));
  const mixed = muxArgs(timeline, "list", "voice.wav", "out.mp4", { file: "music.mp3", levelDb: -18 });
  assert.deepEqual(mixed.slice(mixed.indexOf("-stream_loop"), mixed.indexOf("-stream_loop") + 4), ["-stream_loop", "-1", "-i", "music.mp3"]);
  const filter = mixed[mixed.indexOf("-filter_complex") + 1]!;
  assert.match(filter, /loudnorm=I=-34/);
  assert.match(filter, /amix=inputs=2:duration=shortest:normalize=0/);
});

test("gives every generated clip the same look", () => {
  const request = clipRequest("A harbour at dawn.", 7.2);
  assert.equal(request.durationSeconds, 8);
  assert.ok(request.prompt.startsWith("A harbour at dawn. ") && request.prompt.includes(production.clipStyle));
});

test("knows a shot already asked for, whatever style text followed it", () => {
  const sent = clipRequest("A harbour at dawn.", 5).prompt;
  assert.equal(shotOf(sent), "A harbour at dawn.");
  assert.ok(sameShot(sent, "a harbour at dawn"));
  assert.ok(sameShot("A harbour at dawn. Cinematic editorial documentary footage: natural light.", sent));
  assert.ok(!sameShot(sent, "A harbour at night"));
});
