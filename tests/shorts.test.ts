import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, test } from "node:test";
import { toAbsolute } from "../src/paths.ts";
import { probe } from "../src/production/compose.ts";
import { productionResult, shortsForRender, startProduction } from "../src/production/pipeline.ts";
import {
  captionChunks,
  describeShort,
  findPauses,
  hashtagLine,
  pickMoments,
  readShorts,
  resolveParts,
  sentenceAt,
  sentenceBefore,
  shortArgs,
  SIZE,
  type Spoken,
} from "../src/production/shorts.ts";
import { destroy, OUTPUT, testApp, testScript } from "./helpers.ts";

/** Sentences of 4 seconds with 1 second between, a new scene every 3. */
function spoken(texts: string[]): Spoken[] {
  return texts.map((text, i) => ({
    text,
    start: i * 5,
    end: i * 5 + 4,
    scene: Math.floor(i / 3),
    firstInScene: i % 3 === 0,
    lastInScene: i % 3 === 2 || i === texts.length - 1,
    firstInChapter: i % 6 === 0,
  }));
}

// Shorter than the real limits, so these 75 seconds hold several.
const settings = { count: 3, minSeconds: 9, maxSeconds: 25 };

describe("choosing moments", () => {
  const sentences = spoken([
    "In 1858 a cable crossed the Atlantic.", // 0: cold open with a figure
    "It worked for three weeks.",
    "Then it died.",
    "Engineers argued for years.", // 3
    "They blamed one man.",
    "The truth was more complicated.",
    "Today 99% of traffic runs under the sea.", // 6
    "Satellites carry almost none of it.",
    "Ships still lay every cable by hand.",
    "That makes repairs slow.", // 9
    "Which is why spares matter.",
    "Few countries can afford them.",
    "In 2022 Tonga lost its only cable.", // 12
    "The whole country went offline.",
    "As we saw earlier, it took weeks to fix.",
  ]);

  test("prefers the cold open and openings with figures, never one that leans on the sentence before", () => {
    const moments = pickMoments(sentences, settings);
    assert.equal(moments.length, 3);
    assert.equal(moments[0]!.first, 0);
    for (const m of moments) assert.doesNotMatch(sentences[m.first]!.text, /^(It|They|That|Which)\b/);
    assert.ok(moments.some((m) => m.first === 6));
  });

  test("moments do not overlap and fit the length limits", () => {
    const moments = pickMoments(sentences, settings);
    for (const m of moments) {
      const seconds = m.end - m.start;
      assert.ok(seconds >= settings.minSeconds && seconds <= settings.maxSeconds, `${seconds}s`);
      // Cut between sentences, never into one.
      assert.ok(m.start <= sentences[m.first]!.start && m.start >= (sentences[m.first - 1]?.end ?? 0));
      assert.ok(m.end >= sentences[m.last]!.end && m.end <= (sentences[m.last + 1]?.start ?? Infinity));
    }
    const sorted = [...moments].sort((a, b) => a.first - b.first);
    for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i]!.first > sorted[i - 1]!.last);
  });

  test("avoids a run that points at another part of the video", () => {
    const moments = pickMoments(sentences, settings);
    const tonga = moments.find((m) => m.first === 12);
    assert.ok(!tonga || tonga.last < 14);
  });

  test("makes none from a video shorter than a Short", () => {
    assert.deepEqual(pickMoments(sentences.slice(0, 1), settings), []);
  });

  test("the owner's starts and ends are kept", () => {
    assert.equal(sentenceAt(sentences, 30.5), 6);
    assert.equal(sentenceAt(sentences, 34.5), 7, "between sentences, the next one");
    assert.equal(sentenceBefore(sentences, 44), 8);
    const [chosen] = pickMoments(sentences, settings, [{ first: 3, last: 8 }]);
    assert.equal(chosen!.first, 3);
    assert.equal(chosen!.last, 8);
    const [opened] = pickMoments(sentences, settings, [{ first: 4 }]);
    assert.equal(opened!.first, 4, "a leaning opening is allowed when the owner picks it");
  });

  test("a Short can join parts and skip what lies between", () => {
    const parts = resolveParts(sentences, settings, [{ start: 0, end: 9 }, { start: 30, end: 34 }]);
    assert.deepEqual(parts.map((p) => [p.first, p.last]), [[0, 1], [6, 6]]);
    assert.throws(() => resolveParts(sentences, settings, [{ start: 30, end: 34 }, { start: 0, end: 9 }]), /follow one another/);
  });
});

describe("captions", () => {
  const sentence = (text: string, pauses?: number[]): Spoken => ({
    text, start: 10, end: 14, scene: 0, firstInScene: true, lastInScene: true, firstInChapter: false, ...(pauses ? { pauses } : {}),
  });

  test("a few words at a time, breaking after punctuation, covering the measured sentence exactly", () => {
    const chunks = captionChunks(sentence("More than 1.7 million kilometres of fibre-optic cable, laid by ships, crosses the oceans."));
    assert.ok(chunks.length >= 3);
    for (const c of chunks) assert.ok(c.text.split(" ").length <= 4, c.text);
    assert.ok(chunks.some((c) => c.text.endsWith("cable,")));
    assert.equal(chunks[0]!.start, 10);
    assert.ok(Math.abs(chunks.at(-1)!.end - 14) < 1e-9);
    for (let i = 1; i < chunks.length; i++) assert.equal(chunks[i]!.start, chunks[i - 1]!.end);
    assert.equal(chunks.map((c) => c.text).join(" "), "More than 1.7 million kilometres of fibre-optic cable, laid by ships, crosses the oceans.");
  });

  test("a caption does not end on a word that leans on the next", () => {
    const chunks = captionChunks(sentence("Websites across the internet broke with it."));
    for (const c of chunks.slice(0, -1)) assert.doesNotMatch(c.text, /\b(the|a|of|with)$/i, c.text);
    assert.equal(chunks.map((c) => c.text).join(" "), "Websites across the internet broke with it.");
  });

  test("a break after a comma moves to the silence measured nearest to it", () => {
    const estimated = captionChunks(sentence("It worked for weeks, and then it died suddenly."));
    const comma = estimated.findIndex((c) => c.text.endsWith(","));
    const pause = estimated[comma]!.end + 0.3;
    const snapped = captionChunks(sentence("It worked for weeks, and then it died suddenly.", [pause]));
    assert.equal(snapped[comma]!.end, pause);
    assert.equal(snapped[comma + 1]!.start, pause);
  });

  test("finds the silences inside speech", () => {
    const rate = 8000;
    const seconds = 2;
    const wav = Buffer.alloc(44 + rate * seconds * 2);
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate * seconds * 2, 40);
    for (let i = 0; i < rate * seconds; i++) {
      const t = i / rate;
      const quiet = t > 0.9 && t < 1.1; // a 200 ms pause in the middle
      wav.writeInt16LE(quiet ? 0 : Math.round(8000 * Math.sin(2 * Math.PI * 220 * t)), 44 + i * 2);
    }
    const pauses = findPauses(wav, 0, seconds);
    assert.equal(pauses.length, 1);
    assert.ok(Math.abs(pauses[0]! - 1) < 0.02, String(pauses[0]));
  });
});

describe("the Short's file", () => {
  test("cuts and joins the parts and lays the picture out upright", () => {
    const args = shortArgs(
      {
        video: "in put.mp4",
        parts: [{ start: 12.5, end: 32.5 }, { start: 40, end: 50 }],
        fps: 30,
        backdrop: "backdrop.png",
        mask: "mask.png",
        overlays: [{ file: "hook.png", y: 0 }, { file: "cap.png", y: 1215, from: 2, to: 4 }],
      },
      "out.mp4",
    );
    assert.equal(args[args.indexOf("-ss") + 1], "12.500");
    assert.equal(args[args.lastIndexOf("-ss") + 1], "40.000");
    assert.equal(args.filter((a) => a === "in put.mp4").length, 2, "each part is its own input");
    assert.equal(args.filter((a) => a === "-reinit_filter").length, 2, "overlays survive a change between segments");
    const graph = args[args.indexOf("-filter_complex") + 1]!;
    assert.match(graph, /\[pv0\]\[pa0\]\[pv1\]\[pa1\]concat=n=2:v=1:a=1/);
    assert.match(graph, /\[2:v\]overlay=0:0\[bg\]/, "the backdrop over the blurred copy");
    assert.match(graph, /\[card0\]\[mask\]alphamerge/, "the picture cut to the card's shape");
    assert.match(graph, /\[v0\]\[4:v\]overlay=0:0\[v1\]/, "a lasting overlay is a plain still");
    // A timed one is a still repeated while it shows, moved to its time, fading in as it rises.
    const caption = args.indexOf("cap.png");
    assert.deepEqual(args.slice(caption - 7, caption), ["-loop", "1", "-framerate", "30", "-t", "2.160", "-i"]);
    assert.match(graph, /\[5:v\]format=rgba,fade=t=in:st=0:d=[\d.]+:alpha=1,trim=start=[\d.]+,setpts=PTS-STARTPTS\+2\.000\/TB\[o1\]/);
    assert.match(graph, /\[v1\]\[o1\]overlay=x=0:y='1215\+\d+\*max\(0,1-\(t-2\.000\)\/[\d.]+\)':eof_action=pass:enable='lt\(t,4\.000\)'\[v2\]/);
    assert.equal(args[args.lastIndexOf("-t") + 1], "30.000");
    assert.match(graph, new RegExp(`scale=${SIZE.width}:${SIZE.height}`));
  });

  test("hashtags: #Shorts first, cleaned, without repeats", () => {
    assert.equal(hashtagLine(["#Internet", "subsea cables", "#shorts", "#internet"]), "#Shorts #Internet #subseacables");
  });

  test("the description discloses the synthetic voice and asks for the Shorts shelf", () => {
    const script = testScript("alpha");
    const text = describeShort(script, script.scenes, "A title", ["#Cables"]);
    assert.match(text, /^A title\n/);
    assert.match(text, /synthetic voice/);
    assert.match(text, /#Shorts #Cables\n$/);
  });
});

describe("Shorts in production", () => {
  let context: ReturnType<typeof testApp>;
  beforeEach(() => (context = testApp()));
  afterEach(() => destroy(context));

  test("a production records its Shorts, and a video too short for one simply has none", async () => {
    const job = startProduction(context.app.production, testScript("alpha"), OUTPUT);
    await context.app.productionWorker.run({ untilIdle: true });
    assert.equal(context.app.queue.get(job.id)!.status, "succeeded");
    const render = productionResult(context.app.production, job.id)!;
    assert.deepEqual(await readShorts(context.dataDir, render.projectId, render.cacheKey), []);
  });

  test("cuts an upright Short with sound from a finished video", async () => {
    const job = startProduction(context.app.production, testScript("alpha"), OUTPUT);
    await context.app.productionWorker.run({ untilIdle: true });
    const { projectId } = job.payload as { projectId: string };
    const { shorts } = await shortsForRender(context.app.production, projectId, {
      settings: { count: 1, minSeconds: 1, maxSeconds: 58 },
    });
    assert.equal(shorts.length, 1);
    const file = toAbsolute(context.dataDir, shorts[0]!.file);
    const info = await probe(file);
    const picture = info.streams.find((s) => s.codec_type === "video")!;
    assert.deepEqual([picture.width, picture.height], [SIZE.width, SIZE.height]);
    assert.ok(info.streams.some((s) => s.codec_type === "audio"));
    assert.ok(Math.abs(Number(info.format.duration) - shorts[0]!.seconds) < 0.2);
    assert.match(readFileSync(toAbsolute(context.dataDir, shorts[0]!.description), "utf8"), /#Shorts/);
    // The owner's plan, in two parts, replaces the files of the earlier choice.
    const again = await shortsForRender(context.app.production, projectId, {
      plan: [{ parts: [{ start: 0, end: 1.6 }, { start: 2 }], hook: "Few, then many", title: "Ships on a canal", hashtags: ["#Canals"] }],
      settings: { count: 1, minSeconds: 1, maxSeconds: 58 },
    });
    const [planned] = again.shorts;
    assert.equal(planned!.parts.length, 2);
    assert.equal(planned!.hook, "Few, then many");
    assert.match(readFileSync(toAbsolute(context.dataDir, planned!.description), "utf8"), /^Ships on a canal\n[\s\S]*#Shorts #Canals/);
    const joined = await probe(toAbsolute(context.dataDir, planned!.file));
    assert.ok(Math.abs(Number(joined.format.duration) - planned!.seconds) < 0.2);
    assert.notEqual(planned!.file, shorts[0]!.file);
    assert.ok(!existsSync(file));
  });
});
