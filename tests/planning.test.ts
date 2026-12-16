// Rules that need no FFmpeg: sentence splitting, what the planner may put on screen, and the
// reading of library answers. No test here reaches a real service.
import assert from "node:assert/strict";
import { test } from "node:test";
import { toScenes } from "../src/planning/engine.ts";
import type { Plan } from "../src/planning/model.ts";
import { joinRepeats } from "../src/planning/produce.ts";
import { checkVisual, textCard } from "../src/planning/visuals.ts";
import { framing } from "../src/render/clip.ts";
import { LibraryOfCongressSearch } from "../src/providers/stock/loc.ts";
import { exifSeconds, NasaSearch } from "../src/providers/stock/nasa.ts";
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
  for (const written of ["About 3 ships; 1.7 million km of cable.", "3 ships and 1.7-million km."]) {
    assert.ok("visual" in checkVisual({ template: "bars", json: bars(1_700_000) }, 2, written), written);
  }
  assert.ok("problem" in checkVisual({ template: "bars", json: bars(1_700_000) }, 2, "3 ships, 1.7 km."));
  assert.ok("problem" in checkVisual({ template: "compare", json: "{}" }, 1, ""));
  assert.ok("problem" in checkVisual({ template: "bars", json: "not json" }, 1, ""));
});

test("diagram templates: arrows must join two parts, and their words carry only the script's figures", () => {
  const sketch = (links: object[]) =>
    JSON.stringify({ heading: "How it cools", parts: [{ label: "Fans", icon: "fan" }, { label: "Servers", icon: "server" }], links });
  assert.ok("visual" in checkVisual({ template: "sketch", json: sketch([{ from: 0, to: 1, tone: "cold" }]) }, 1, ""));
  for (const loose of [{ from: 0, to: 0 }, { from: 0, to: 3 }]) {
    assert.match((checkVisual({ template: "sketch", json: sketch([loose]) }, 1, "") as { problem: string }).problem, /does not join/);
  }
  const flow = JSON.stringify({ heading: "A photo travels 4000 km", stops: [{ label: "Phone", icon: "phone" }, { label: "Server", icon: "server" }] });
  assert.match((checkVisual({ template: "flow", json: flow }, 1, "It travels far.") as { problem: string }).problem, /4000 is not in the script/);
  assert.ok("visual" in checkVisual({ template: "flow", json: flow }, 1, "It travels 4,000 km."));
  const unknownIcon = JSON.stringify({ heading: "A route", stops: [{ label: "A", icon: "rocket" }, { label: "B", icon: "server" }] });
  assert.ok("problem" in checkVisual({ template: "flow", json: unknownIcon }, 1, ""));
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
  subject: "",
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

const routes = (answers: Record<string, unknown>) =>
  (async (input: string | URL) => {
    const address = String(input);
    const key = Object.keys(answers).find((part) => address.includes(part));
    return key ? new Response(JSON.stringify(answers[key])) : new Response("", { status: 404 });
  }) as typeof fetch;

test("takes only NASA's own material, with a rendition that fills the frame", async () => {
  assert.deepEqual([exifSeconds("12.5 s"), exifSeconds("0:01:05"), exifSeconds(undefined)], [12.5, 65, undefined]);
  const item = (nasa_id: string, extra: object = {}) => ({
    href: `https://images-assets.nasa.gov/video/${nasa_id}/collection.json`,
    data: [{ nasa_id, title: "Ocean", center: "GSFC", ...extra }],
    links: [{ href: `http://images-assets.nasa.gov/video/${nasa_id}/a~thumb.jpg`, render: "image" }],
  });
  const nasa = new NasaSearch({
    fetcher: routes({
      "/search": { collection: { items: [item("own one"), item("other", { secondary_creator: "NOAA/C. German (WHOI)" })] } },
      "collection.json": ["http://x.example/a~orig.mp4", "http://x.example/a~medium.mp4", "http://x.example/metadata.json"],
      "metadata.json": { "QuickTime:Duration": "0:00:40", "QuickTime:ImageWidth": 3840, "QuickTime:ImageHeight": 2160 },
    }),
  });
  const found = await nasa.search("ocean", "video");
  assert.equal(found.length, 1);
  assert.deepEqual(
    [found[0]!.fileUrl, found[0]!.width, found[0]!.height, found[0]!.durationSeconds, found[0]!.credit],
    ["https://x.example/a~medium.mp4", 1280, 720, 40, "NASA/GSFC"],
  );
});

test("takes Library of Congress pictures only when no restrictions are known", async () => {
  const picture = (rights: string) => ({
    item: { rights_advisory: [rights], contributor_names: ["Ann"] },
    resources: [{ files: [[{ url: "//tile.loc.gov/a.jpg", mimetype: "image/jpeg", width: 1600, height: 1200 }]] }],
  });
  const library = new LibraryOfCongressSearch({
    spacingMs: 0,
    fetcher: routes({
      "/photos/": { results: ["1", "2"].map((n) => ({ id: `http://www.loc.gov/item/${n}/`, title: `Cable ${n}` })) },
      "/item/1/": picture("No known restrictions on publication."),
      "/item/2/": picture("Rights status not evaluated."),
    }),
  });
  const found = await library.search("cable", "image");
  assert.deepEqual(found.map((f) => [f.title, f.fileUrl, f.credit]), [["Cable 1", "https://tile.loc.gov/a.jpg", "Ann, Library of Congress"]]);
  assert.deepEqual(await library.search("cable", "video"), []);
});

test("shows a repeated text card once, and crops only footage that is close to the frame's shape", () => {
  const card = (key: string, line: string) => ({
    key,
    data: {
      chapter: "One",
      title: line,
      transition: "fade" as const,
      sentences: [key],
      visual: textCard("One", line),
      source: "animation" as const,
      searched: true,
      candidates: [],
    },
  });
  const joined = joinRepeats([card("a", "Same"), card("b", "Same"), card("c", "Other")]);
  assert.deepEqual(joined.map((s) => [s.key, s.data.sentences]), [["a", ["a", "b"]], ["c", ["c"]]]);

  assert.match(framing({ width: 1280, height: 720 }, 1920, 1080, { x: 0.5, y: 0.5 }), /crop=/);
  assert.doesNotMatch(framing({ width: 720, height: 960 }, 1920, 1080, { x: 0.5, y: 0.5 }), /crop=/);
});

test("footage accepts an animation on top, and its cue must point at a narration sentence", async () => {
  const { cuesIn, visualSchema } = await import("../src/render/templates.ts");
  const source = `media/${"a".repeat(64)}.mp4`;
  const clip = visualSchema.parse({ template: "clip", source, overlay: { template: "stat", figure: "176 TWh", caption: "US data centers, 2023", cue: 1 } });
  assert.deepEqual(cuesIn(clip), [1]);
  assert.throws(() => visualSchema.parse({ template: "clip", source, overlay: { template: "kinetic", lines: [{ text: "x" }] } }));
  assert.throws(() => visualSchema.parse({ template: "clip", source, overlay: { template: "callout", title: "x".repeat(60) } }));
});

test("unit grids require consistent counts and new graphics only show supported figures", () => {
  const grid = { heading: "Centers", total: 22, selected: 17, label: "Reporting", caption: "One per center", source: "Example" };
  const check = (template: string, data: object, material: string) =>
    checkVisual({ template, json: JSON.stringify(data) }, 2, material);
  assert.ok("visual" in check("units", grid, "17 of 22 centers"));
  assert.ok("problem" in check("units", grid, "22 centers"));
  assert.ok("problem" in check("units", { ...grid, selected: 23 }, "23 of 22"));
  const rows = [{ label: "Monday", detail: "3 departures" }, { label: "Tuesday", detail: "4 departures" }];
  assert.ok("problem" in check("ledger", { heading: "Flights", rows, look: "board", source: "Example" }, "3 flights"));
  const pipe = { mode: "branch", heading: "Flow", left: "A", right: "B", before: "1 pipe", after: "3 pipes", source: "Illustration" };
  assert.ok("problem" in check("conduit", pipe, "1 pipe"));
});
