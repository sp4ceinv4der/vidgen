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

test("points at repeats a viewer would notice", () => {
  const file = (n: number, ext = "mp4") => `media/${String(n).repeat(64)}.${ext}`;
  const footage = (id: string, source: string) => ({ id, title: id, chapter: "Inside", narration: [`Scene ${id} shows something.`], tags: [], visual: { template: "clip", source } });
  const pictured = (id: string, picture: string) => ({ ...scene(id, "Inside", `Card ${id} says something.`), visual: { template: "kinetic", lines: [{ text: id }], picture: { file: picture, credit: "Own" } } });
  const repeats = scriptSchema.parse({
    ...script,
    scenes: [footage("a", file(1)), footage("b", file(1)), footage("c", file(2)), footage("d", file(3)), pictured("e", file(4, "png")), footage("f", file(5)), pictured("g", file(4, "png"))],
  });
  const timing = repeats.scenes.map((s) => ({ id: s.id, audioSeconds: 6, sentences: [{ text: s.narration[0]!, start: 0, end: 6 }] }));
  const described = new Map([
    ["a", "thermometer, heat, summer sky"],
    ["c", "network, ethernet cable, network switch, server rack, port"],
    ["d", "ethernet cable, network switch, router, server rack, connection"],
    ["f", "a city street with traffic"],
  ]);
  const report = reviewProduction(repeats, timing, { width: 1920, height: 1080, fps: 30 }, { lookalikes: [["a", "f"]] }, described)
    .map((f) => f.message)
    .join("\n");
  assert.match(report, /same picture in more than one scene: a and b/);
  assert.match(report, /same picture on more than one card: e and g/);
  assert.match(report, /same kind of shot: c and d/);
  assert.doesNotMatch(report, /same kind of shot: .*a and/);
  assert.match(report, /look nearly the same on screen: a and f/);
  assert.doesNotMatch(report, /text cards running/);
  assert.match(reviewProduction(script, audio, { width: 1920, height: 1080, fps: 30 }, {}).map((f) => f.message).join("\n"), /Three or more text cards running, the third at: three/);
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

test("checks the final card mix and spots a truncated figure and repeated wording across designs", () => {
  const scenes = Array.from({ length: 9 }, (_, i) => scene("s" + i, "Chapter", "An example."));
  scenes[2]!.visual.lines[0]!.text = "One link";
  scenes[5]!.visual = { ...scenes[5]!.visual, lines: [{ text: "ONE   LINK" }] };
  const clip = {
    ...scene("last", "Chapter", "More than sixty."),
    visual: {
      template: "clip", source: `media/${"a".repeat(64)}.mp4`, credit: "Sample",
      overlay: { template: "stat", figure: "More than…", caption: "Routers" },
    },
  };
  const film = scriptSchema.parse({ ...script, scenes: [...scenes, clip] });
  const report = reviewProduction(film, film.scenes.map(() => ({ audioSeconds: 6 })), { width: 1920, height: 1080, fps: 30 }, {});
  const messages = report.map((f) => f.message).join("\n");
  assert.match(messages, /kinetic \(9, target at most 8\)/);
  assert.match(messages, /Repeated card wording in s2 and s5/);
  assert.match(messages, /incomplete figure on footage in last/);
});
