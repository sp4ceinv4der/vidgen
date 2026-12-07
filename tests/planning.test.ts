// Rules that need no FFmpeg: sentence splitting, what the planner may put on screen, and the
// reading of library answers. No test here reaches a real service.
import assert from "node:assert/strict";
import { test } from "node:test";
import { toScenes } from "../src/planning/engine.ts";
import type { Plan } from "../src/planning/model.ts";
import { checkVisual } from "../src/planning/visuals.ts";
import { PexelsSearch } from "../src/providers/stock/pexels.ts";
import { commonsLicence, WikimediaSearch } from "../src/providers/stock/wikimedia.ts";
import { MAX_SENTENCE, splitSentences } from "../src/scriptwriting/sentences.ts";

test("splits narration into spoken sentences, none too long for the voice", () => {
  assert.deepEqual(splitSentences("Dr. Smith arrived in 1869. The canal opened!  Why?"), [
    "Dr. Smith arrived in 1869.",
    "The canal opened!",
    "Why?",
  ]);
  const long = `${"a very long clause, ".repeat(30)}and the end.`;
  const parts = splitSentences(long);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= MAX_SENTENCE));
  assert.equal(parts.join(" ").replace(/\s+/g, " "), long);
});

const bars = (value: number) =>
  JSON.stringify({ heading: "Ships", unit: "a day", bars: [{ label: "Then", value: 3, cue: 0 }, { label: "Now", value, cue: 9 }] });

test("puts only figures from the script on screen, and keeps cues inside the scene", () => {
  const good = checkVisual({ template: "bars", json: bars(1200) }, 2, "About 3 ships, now 1,200 a day.");
  assert.ok("visual" in good && good.visual.template === "bars");
  assert.equal(good.visual.bars[1]!.cue, 1);

  const invented = checkVisual({ template: "bars", json: bars(5000) }, 2, "About 3 ships.");
  assert.match((invented as { problem: string }).problem, /5000 is not in the script/);
  assert.ok("problem" in checkVisual({ template: "compare", json: "{}" }, 1, ""));
  assert.ok("problem" in checkVisual({ template: "bars", json: "not json" }, 1, ""));
});

const proposed = (values: Partial<Plan["scenes"][number]>): Plan["scenes"][number] => ({
  title: "Scene",
  from: 0,
  to: 0,
  transition: "fade",
  show: "footage",
  parameters: "",
  shows: "A ship",
  queries: ["ship"],
  aiPrompt: "",
  year: "",
  caption: "",
  card: "A ship",
  ...values,
});

test("covers every approved sentence once, in order and word for word", () => {
  const long = Array.from({ length: 6 }, (_, i) => `Sentence ${i} ${"word ".repeat(12).trim()}.`);
  const scenes = toScenes(
    // Overlapping, out of order and stopping short of the end.
    { scenes: [proposed({ from: 3, to: 3, show: "kinetic", parameters: "{}" }), proposed({ from: 0, to: 2 })] },
    long,
    "Chapter",
    long.join(" "),
  );
  assert.deepEqual(scenes.flatMap((s) => s.sentences), long);
  assert.ok(scenes.filter((s) => s.footage).length > 1, "a long footage scene is split");
  assert.ok(scenes.every((s) => s.visual), "every scene can be rendered");
  assert.match(scenes.at(-1)!.note!, /kinetic could not be used/);
});

const answering = (body: object) => (async () => new Response(JSON.stringify(body))) as typeof fetch;

test("accepts only licences the media library allows", async () => {
  assert.equal(commonsLicence("CC BY 4.0"), "cc-by");
  assert.equal(commonsLicence("Public domain"), "public-domain");
  assert.equal(commonsLicence("CC0"), "cc0");
  for (const refused of ["CC BY-SA 4.0", "CC BY-NC 2.0", "GFDL", "Fair use", ""]) {
    assert.equal(commonsLicence(refused), undefined, refused);
  }

  const file = (title: string, licence: string) => ({
    title,
    imageinfo: [
      {
        url: "https://upload.example/a.webm",
        descriptionurl: `https://commons.example/${title}`,
        thumburl: "https://upload.example/480px-a.jpg",
        mime: "video/webm",
        width: 1920,
        height: 1080,
        duration: 20,
        extmetadata: { LicenseShortName: { value: licence }, Artist: { value: '<a href="x">Ann &amp; Bo</a>' } },
      },
    ],
  });
  const commons = new WikimediaSearch({
    fetcher: answering({ query: { pages: { 1: file("File:A", "CC BY 4.0"), 2: file("File:B", "CC BY-SA 4.0") } } }),
  });
  const found = await commons.search("canal", "video");
  assert.equal(found.length, 1);
  assert.equal(found[0]!.credit, "Ann & Bo, CC BY 4.0, via Wikimedia Commons");
});

test("takes the Pexels file that fills the frame and names the videographer", async () => {
  const sized = (width: number) => ({ file_type: "video/mp4", width, height: (width * 9) / 16, link: `https://v.example/${width}.mp4` });
  const pexels = new PexelsSearch({
    apiKey: () => "key-123456",
    fetcher: answering({
      videos: [
        {
          url: "https://www.pexels.com/video/cargo-ship-in-a-canal-123/",
          image: "https://images.example/still.jpg?x=1",
          duration: 14,
          user: { name: "Ann" },
          video_files: [sized(3840), sized(1280), sized(1920)],
        },
      ],
    }),
  });
  const [item] = await pexels.search("ship", "video");
  assert.equal(item!.fileUrl, "https://v.example/1920.mp4");
  assert.equal(item!.title, "cargo ship in a canal");
  assert.equal(item!.credit, "Video: Ann / Pexels");
});
