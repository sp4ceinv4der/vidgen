// Renders one showreel of the whole animation toolkit: every template, every map look and camera
// opening, every portrait mood, every overlay, on licensed pictures and footage from the media
// library. Numbers marked SAMPLE are illustrative, not verified facts.
//
// Usage: node scripts/render-samples.ts [--reel=name] [segment ...]
// Segments are rendered once into documentary-data/cache/toolkit-reel/ and reused, so the run
// resumes after an interruption; name segments to render them again. The reel is written to
// documentary-data/samples/toolkit-showreel.mp4. With --reel=name, only the named segments are
// rendered and joined, in the order given, into documentary-data/samples/<name>.mp4: a short reel
// of what changed.
import { aviationScenes } from "./aviation-scenes.ts";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import sharp from "sharp";
import { runTool } from "../src/ffmpeg.ts";
import { createSegmenter } from "../src/media/cutout.ts";
import { frameColour } from "../src/media/logos.ts";
import { findPhotoSubject, findSubject, type Subject } from "../src/media/subject.ts";
import { ClipRenderer } from "../src/render/clip.ts";
import { imagePath } from "../src/render/page.ts";
import { PlaywrightSceneRenderer } from "../src/render/renderer.ts";
import { TEMPLATES, visualSchema, type Visual } from "../src/render/templates.ts";
import { resolveDataDir, ROOT_DIR } from "../src/paths.ts";
import { readMotion } from "../src/media/motion.ts";

const NOTE = "SAMPLE DATA: illustrative numbers for a template test, not verified facts";
const FPS = 25;
const SIZE = { width: 1920, height: 1080 };
const CUES = { 0: 1.2, 1: 3, 2: 5, 3: 7, 4: 9 };
const WORKERS = 3;

const dataDir = resolveDataDir();
const partsDir = join(dataDir, "cache", "toolkit-reel");
const output = join(dataDir, "samples", "toolkit-showreel.mp4");
mkdirSync(partsDir, { recursive: true });
mkdirSync(join(dataDir, "samples"), { recursive: true });

// Pictures and footage come from the media library, where each has a known licence and credit.
const db = new Database(join(dataDir, "database", "documentary.sqlite"), { readonly: true });
function media(prefix: string) {
  const row = db.prepare("select relative_path as path, credit from media where hash like ?").get(`${prefix}%`) as
    | { path: string; credit: string }
    | undefined;
  if (!row) throw new Error(`No library media starts with ${prefix}`);
  return { file: row.path.replace(/^library\//, ""), credit: row.credit };
}
/** A cut-out from the library: a subject cut from a licensed photograph, carrying its credit. */
const cut = (prefix: string) => ({ ...media(prefix), cutout: true });
/** Real clouds cut from licensed photographs of a blue sky (src/media/clouds.ts). */
const CLOUDS = () => ["2f2652ace6", "ec40137136", "3b234f6890", "fdcf78f9ad"].map(cut);
/** A moving cut-out (src/media/motion.ts): its sheet, and the layout its library record gives. */
function moving(prefix: string) {
  const { description } = db.prepare("select description from media where hash like ?").get(`${prefix}%`) as { description: string };
  const layout = readMotion(description);
  if (!layout) throw new Error(`${prefix} is not a moving cut-out`);
  return { picture: cut(prefix), motion: { frames: layout.frames, columns: layout.columns, rate: layout.rate } };
}

// A cut-out of the public-domain portrait content/images/suez/lesseps.jpg (made with the app's
// cut-out model), stored in the library folder under its content hash like any library picture.
const cutSource = join(dataDir, "samples", "portrait", "lesseps-cut.png");
const cutHash = createHash("sha256").update(readFileSync(cutSource)).digest("hex");
mkdirSync(join(dataDir, "library", "media"), { recursive: true });
copyFileSync(cutSource, join(dataDir, "library", "media", `${cutHash}.png`));
const LESSEPS_CUT = { file: `media/${cutHash}.png`, credit: "Nadar, Rijksmuseum, CC0", cutout: true };
// NASA's Blue Marble shaded relief (public domain), for maps and globes painted in relief.
const RELIEF = () => media("2259add157");

// The Suez documentary's own visuals, reused as real examples.
const suez = JSON.parse(readFileSync(join(ROOT_DIR, "content", "suez-canal.json"), "utf8"));
function suezVisual(template: string): Record<string, unknown> {
  let found: Record<string, unknown> | undefined;
  const walk = (value: unknown): void => {
    if (found || typeof value !== "object" || value === null) return;
    if (!Array.isArray(value) && (value as { template?: string }).template === template) found = value as Record<string, unknown>;
    else Object.values(value).forEach(walk);
  };
  walk(suez);
  if (!found) throw new Error(`The Suez content has no ${template} visual`);
  return found;
}

// Overlays that point at an object need its outline, found by the app's segmenter as in planning.
const segmenter = createSegmenter(join(dataDir, "cache", "models"));
const subjects = new Map<string, Promise<Subject | undefined>>();
async function outlineOf(source: string, start: number) {
  const key = `${source}@${start}`;
  if (!subjects.has(key)) subjects.set(key, findSubject(segmenter, imagePath(source, dataDir), start, 8));
  const subject = await subjects.get(key)!;
  if (!subject || subject.outline.length < 8) throw new Error(`No object found in ${source}`);
  const xs = subject.outline.map(([x]) => x), ys = subject.outline.map(([, y]) => y);
  return { outline: subject.outline, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as [number, number, number, number] };
}

interface Segment {
  name: string;
  /** Shown on the tag in the corner. */
  label: string;
  seconds: number;
  /** The parameters, or a function that works them out (outlines, logo colours) when the part is rendered. */
  visual: object | (() => Promise<object> | object);
}

const portrait = (mood: string, line: string, picture: object, name: string) => ({
  template: "portrait", kicker: "Sample", name, mood, cue: 1, lines: [{ text: line, cue: 0 }], picture,
});
const footage = (prefix: string, start: number, extra: object = {}) => {
  const { file, credit } = media(prefix);
  return { template: "clip", source: file, credit, start, ...extra };
};
// Footage the segmenter finds one still object in: a courthouse and a thermometer.
const COURTHOUSE = { source: "7ec2ba2c1b", start: 0.5, title: "The courthouse" };
const THERMOMETER = { source: "75a908c2c8", start: 0.5, title: "The thermometer" };
const mark = (style: string, object: typeof COURTHOUSE) => async () => ({
  ...footage(object.source, object.start),
  overlay: { template: "mark", style, ...(await outlineOf(media(object.source).file, object.start)), kicker: "Sample", title: object.title, cue: 1 },
});

const segments: Segment[] = [
  {
    name: "title", label: "", seconds: 6,
    visual: { template: "title", kicker: "Animation toolkit", title: "Everything we can draw", highlight: "draw", subtitle: "Every template, look and overlay, on licensed pictures", cue: 1, image: media("120b4d639b") },
  },
  {
    name: "photo", label: "photo · prints and full-frame photographs", seconds: 12,
    visual: {
      template: "photo",
      slides: [
        { image: media("54b84d8515"), layout: "print", cue: 0, kicker: "Air defence", year: "1958", caption: "The AN/FSQ-7, built by IBM for the SAGE network." },
        { image: media("0e0159b1a6"), layout: "full", cue: 1, caption: "A SAGE console, now at the Computer History Museum.", camera: [{ x: 0.5, y: 0.5, zoom: 1 }, { x: 0.5, y: 0.45, zoom: 1.4, cue: 1, seconds: 3 }] },
        { image: media("3116ee7635"), layout: "full", cue: 3, kicker: "Mainframes", year: "1964", caption: "IBM announces the System/360." },
      ],
    },
  },
  { name: "map-routes", label: "map · paper globe, routes and ships", seconds: 12, visual: () => suezVisual("map") },
  {
    name: "map-relief", label: "map · the same globe in shaded relief", seconds: 12,
    visual: () => ({ ...suezVisual("map"), relief: RELIEF() }),
  },
  {
    name: "map-pullback", label: "map · coral look, pull-back, places, measure and badge", seconds: 10,
    visual: {
      template: "map", kicker: "Ashburn, Virginia", heading: "Data Center Alley", look: "coral", opening: "pullback", detail: "10m", source: NOTE,
      camera: [{ center: [-77.49, 39.04], zoom: 150 }, { center: [-77.0, 39.0], zoom: 105, cue: 2, seconds: 3 }],
      places: [
        { label: "Ashburn", at: [-77.49, 39.04], cue: 0, side: "left" },
        { label: "Leesburg", at: [-77.564, 39.116], cue: 2, side: "left" },
        { label: "Dulles Airport", at: [-77.456, 38.953], cue: 2, side: "left" },
        { label: "Washington", at: [-77.037, 38.907], cue: 3 },
        { label: "Baltimore", at: [-76.61, 39.29], cue: 3 },
      ],
      marks: [
        { kind: "pulse", at: [-77.49, 39.04], cue: 0 },
        { kind: "area", at: [-77.49, 39.04], radiusKm: 12, cue: 1, label: "Sample area", tone: "muted" },
        { kind: "measure", at: [-77.49, 39.04], to: [-77.037, 38.907], cue: 2, label: "To the capital" },
        { kind: "badge", at: [-77.43, 39.006], cue: 3, label: "Sterling · sample 35" },
      ],
    },
  },
  {
    name: "map-push", label: "map · blueprint flat map, push-in, measured line", seconds: 9,
    visual: {
      template: "map", kicker: "Across the North Sea", heading: "Measuring a crossing", look: "blueprint", projection: "flat", opening: "push",
      camera: [{ center: [2.4, 52.2], zoom: 9 }],
      places: [{ label: "London", at: [-0.13, 51.5], cue: 0, side: "left" }, { label: "Amsterdam", at: [4.9, 52.37], cue: 0 }],
      marks: [{ kind: "measure", at: [-0.13, 51.5], to: [4.9, 52.37], cue: 1, label: "London to Amsterdam" }],
    },
  },
  {
    name: "map-drift", label: "map · dusk look, drift, badge and day strip", seconds: 9,
    visual: {
      template: "map", kicker: "Northern Europe", heading: "Where cold air is free", look: "dusk", projection: "flat", opening: "drift",
      camera: [{ center: [8, 58], zoom: 4.5 }], source: NOTE,
      marks: [{ kind: "badge", at: [18.07, 59.33], cue: 0, label: "Stockholm · 60" }, { kind: "badge", at: [10.75, 59.91], cue: 1, label: "Oslo · 25" }],
      strip: { labels: ["Mon", "Tue", "Wed", "Thu", "Fri"], caption: "Days passing (sample)", cue: 2, seconds: 4 },
    },
  },
  {
    name: "map-blockage", label: "map · ink globe, country and a blocked waterway", seconds: 10,
    visual: {
      template: "map", kicker: "March 2021", heading: "One ship, six days", look: "ink", detail: "10m",
      camera: [{ center: [32, 28], zoom: 1.4 }, { center: [32.5, 30.2], zoom: 22, cue: 1, seconds: 3 }],
      countries: [{ name: "Egypt", cue: 0 }],
      places: [{ label: "Ever Given", at: [32.58, 30.02], cue: 2 }],
      blockage: { at: [32.58, 30.02], bearing: 35, cue: 2 },
    },
  },
  {
    name: "timeline", label: "timeline · years to scale with a shaded period", seconds: 11,
    visual: {
      template: "timeline", kicker: "Networks", heading: "How the internet arrived", from: 1960, to: 2010,
      events: [
        { year: 1969, title: "ARPANET", label: "The first message between two computers.", cue: 0 },
        { year: 1983, title: "TCP/IP", label: "ARPANET switches to the protocols still in use.", cue: 1 },
        { year: 1991, title: "The web", label: "Tim Berners-Lee's World Wide Web goes public.", cue: 2 },
        { year: 2006, title: "The cloud", label: "Amazon launches its S3 storage service.", cue: 3 },
      ],
      period: { from: 1969, to: 1990, label: "ARPANET years", cue: 1 },
    },
  },
  {
    name: "bars", label: "bars · bar chart with counting values", seconds: 9,
    visual: {
      template: "bars", kicker: "Sample", heading: "A growing appetite", unit: "Sample units", source: NOTE,
      bars: [{ label: "2015", value: 190, cue: 0 }, { label: "2018", value: 205, cue: 1 }, { label: "2021", value: 240, cue: 1 }, { label: "2024", value: 415, cue: 2, highlight: true }],
    },
  },
  { name: "compare", label: "compare · two quantities as fields of ships", seconds: 9, visual: () => suezVisual("compare") },
  {
    name: "line", label: "line · linear chart bending into a log scale", seconds: 13,
    visual: {
      template: "line", kicker: "Growth", heading: "Slow, then all at once", unit: "Internet users", scale: "morph", morphCue: 3, source: NOTE,
      points: [[1991, 1e3], [1993, 3e4], [1995, 1.6e7], [1998, 1.5e8], [2000, 4e8], [2005, 1e9], [2010, 2e9], [2015, 3.2e9], [2020, 4.6e9]].map(([x, value]) => ({ x, value })),
      notes: [{ x: 2005, label: "A billion people online", cue: 2 }, { x: 1995, label: "The browser era begins", cue: 3 }],
    },
  },
  {
    name: "race", label: "race · bars overtaking each other", seconds: 12,
    visual: {
      template: "race", kicker: "Search engines", heading: "Who answered the questions", unit: "Share of searches, %", source: NOTE,
      steps: [
        ["1997", [["Alpha", 40], ["Beta", 30], ["Gamma", 20], ["Delta", 6], ["Epsilon", 2]]],
        ["1999", [["Alpha", 28], ["Beta", 36], ["Gamma", 18], ["Delta", 12], ["Epsilon", 8]]],
        ["2002", [["Alpha", 12], ["Beta", 30], ["Gamma", 12], ["Delta", 30], ["Epsilon", 14]]],
        ["2006", [["Alpha", 4], ["Beta", 14], ["Gamma", 6], ["Delta", 60], ["Epsilon", 8]]],
        ["2010", [["Alpha", 2], ["Beta", 6], ["Gamma", 2], ["Delta", 82], ["Epsilon", 6]]],
      ].map(([label, values], i) => ({ label, cue: i, values: (values as [string, number][]).map(([name, value]) => ({ name, value })) })),
    },
  },
  {
    name: "network", label: "network · dots growing from a few to thousands", seconds: 10,
    visual: {
      template: "network", kicker: "Exponential", heading: "From four computers to a planet", source: NOTE,
      stages: [{ label: "Hosts connected, early years", value: 4, cue: 0 }, { label: "Hosts, a decade later", value: 100000, cue: 1 }, { label: "Hosts today", value: 5000000000, cue: 3 }],
    },
  },
  {
    name: "globe", label: "globe · night globe turning to each place", seconds: 11,
    visual: {
      template: "globe", kicker: "Connections", heading: "The network crosses the oceans", source: NOTE,
      places: [{ label: "California", lon: -122, lat: 37, cue: 0 }, { label: "London", lon: 0, lat: 51.5, cue: 1 }, { label: "Mumbai", lon: 72.9, lat: 19, cue: 2 }, { label: "Tokyo", lon: 139.7, lat: 35.7, cue: 3 }],
      links: [{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 2, to: 3 }],
    },
  },
  {
    name: "globe-relief", label: "globe · in shaded relief, with a night side", seconds: 11,
    visual: () => ({
      template: "globe", kicker: "Connections", heading: "The network crosses the oceans", source: NOTE, relief: RELIEF(),
      places: [{ label: "California", lon: -122, lat: 37, cue: 0 }, { label: "London", lon: 0, lat: 51.5, cue: 1 }, { label: "Mumbai", lon: 72.9, lat: 19, cue: 2 }, { label: "Tokyo", lon: 139.7, lat: 35.7, cue: 3 }],
      links: [{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 2, to: 3 }],
    }),
  },
  {
    name: "globe-flight", label: "globe · airliners fly above the globe as it turns beneath them", seconds: 14,
    visual: () => ({
      template: "globe", kicker: "In the air", heading: "Flights already flying carried on", source: NOTE, relief: RELIEF(), spin: 1,
      places: [{ label: "London", lon: -0.45, lat: 51.47, cue: 0 }, { label: "New York", lon: -73.78, lat: 40.64, cue: 1 }, { label: "Chicago", lon: -87.9, lat: 41.98, cue: 2 }, { label: "Denver", lon: -104.67, lat: 39.86, cue: 3 }],
      links: [{ from: 0, to: 1, fly: true }, { from: 1, to: 2, fly: true }, { from: 2, to: 3, fly: true }],
    }),
  },
  {
    name: "search", label: "search · a query typed, results appear", seconds: 9,
    visual: {
      template: "search", kicker: "A question typed in 1998", query: "how do i find anything on the web", source: NOTE,
      results: [
        { site: "example-directory.org", title: "A hand-made directory of websites", snippet: "Sites sorted by editors into folders, updated weekly", cue: 1 },
        { site: "example-index.net", title: "Ten thousand pages that mention your words", snippet: "Ranked by how often the words appear on each page", cue: 2 },
        { site: "example-links.com", title: "The page everyone else links to", snippet: "Ranked by who links to it, not by what it says", cue: 3, highlight: true },
      ],
    },
  },
  { name: "portrait-idea", label: "portrait · idea, on a print", seconds: 6, visual: () => portrait("idea", "Then came the idea", media("ca5e248175"), "Tim Berners-Lee") },
  { name: "portrait-thinking", label: "portrait · thinking, on a print", seconds: 6, visual: () => portrait("thinking", "He had to think it through", media("cb10c9f8e4"), "Lord Kelvin") },
  { name: "portrait-confusion", label: "portrait · confusion, on a cut-out", seconds: 6, visual: portrait("confusion", "Nobody understood the plan", LESSEPS_CUT, "Ferdinand de Lesseps") },
  { name: "portrait-shock", label: "portrait · shock", seconds: 6, visual: portrait("shock", "And then the news arrived", LESSEPS_CUT, "Ferdinand de Lesseps") },
  { name: "portrait-anger", label: "portrait · anger", seconds: 6, visual: portrait("anger", "The delays were maddening", LESSEPS_CUT, "Ferdinand de Lesseps") },
  { name: "portrait-money", label: "portrait · money", seconds: 6, visual: portrait("money", "The shares sold in days", LESSEPS_CUT, "Ferdinand de Lesseps") },
  {
    name: "place", label: "place · camera closes in, a pin drops", seconds: 8,
    visual: { template: "place", kicker: "Egypt", label: "Port Said", sub: "Where the canal meets the sea", cue: 1, focus: { x: 0.83, y: 0.72 }, zoom: 2.4, picture: { file: "content/images/suez/port-said.jpg", credit: "Hippolyte Arnoux, public domain" } },
  },
  {
    name: "artifact-blue", label: "artifact · blue block, cut-out object", seconds: 8,
    visual: { template: "artifact", kicker: "1981", year: "1981", lines: ["The IBM PC"], block: "blue", cue: 0, specs: [{ text: "Intel 8088 processor, 4.77 MHz", cue: 1 }, { text: "Sold with two floppy disk drives", cue: 1 }], picture: { file: "content/images/web/ibm-pc-1981.png", credit: "IBM PC 5150, photo by Marcin Wichary. CC BY 2.0", cutout: true } },
  },
  {
    name: "artifact-yellow", label: "artifact · yellow block", seconds: 7,
    visual: { template: "artifact", kicker: "1969", year: "1969", lines: ["The first", "router"], block: "yellow", cue: 0, specs: [{ text: "BBN Interface Message Processor", cue: 1 }], picture: { file: "content/images/web/imp-1969.png", credit: "BBN IMP at UCLA, photo by Steve Jurvetson. CC BY 2.0", cutout: true } },
  },
  {
    name: "artifact-coral", label: "artifact · coral block, photograph", seconds: 7,
    visual: { template: "artifact", kicker: "1946", year: "1946", lines: ["A computer", "the size of a room"], block: "coral", cue: 0, specs: [{ text: "ENIAC: about 18,000 vacuum tubes", cue: 1 }], picture: { file: "content/images/web/eniac-1946.jpg", credit: "ENIAC, U.S. Army photo. Public domain" } },
  },
  {
    name: "artifact-green", label: "artifact · green block", seconds: 7,
    visual: () => ({ template: "artifact", kicker: "1958", year: "1958", lines: ["A computer", "for air defence"], block: "green", cue: 0, specs: [{ text: "AN/FSQ-7, built by IBM for SAGE", cue: 1 }], picture: { ...media("14c9e0b805"), cutout: true } }),
  },
  {
    name: "clipping", label: "clipping · statement with a highlighter sweeping over key lines", seconds: 11,
    visual: {
      template: "clipping", kicker: "Sample", source: "Official statement", date: "Friday, 8 p.m.", headline: "Operators confirm a fault in the central system",
      paragraphs: [
        "At 8 p.m. the operators said that a fault had been found in the central routing system, and that engineers were working to isolate it.",
        "They added that no data had been lost, but that the cause was still unknown and that the outage could last several hours. Customers were advised to wait for further notice.",
        "A full report would follow once service was restored.",
      ],
      marks: [{ text: "a fault had been found", cue: 1 }, { text: "the cause was still unknown", cue: 2 }, { text: "wait for further notice", cue: 3 }],
    },
  },
  {
    name: "outline", label: "outline · photograph with a marker outline, label and callouts", seconds: 10,
    visual: async () => {
      const picture = { file: "content/images/web/eniac-1946.jpg", credit: "ENIAC, U.S. Army photo. Public domain" };
      const seen = await findPhotoSubject(createSegmenter(join(dataDir, "cache", "models")), imagePath(picture.file, dataDir));
      return { template: "outline", kicker: "Sample", label: "The first computer's operator", sub: "Found by the local model", picture, ...(seen ?? { box: [0.25, 0.2, 0.8, 0.85] }), callouts: [{ label: "Vacuum tubes", at: { x: 0.45, y: 0.3 }, cue: 2 }], cue: 1 };
    },
  },
  {
    name: "unfold", label: "unfold · crumpled paper opens into a page", seconds: 9,
    visual: { template: "unfold", kicker: "Sample", year: "1998", lines: ["Search was", "broken"], body: ["Pages ranked by word counts", "Anyone could game the list"], start: 2.6 },
  },
  ...(["fold", "tear", "flip"] as const).map((motion) => ({
    name: `paper-${motion}`,
    label: `paper · ${{ fold: "a folded letter opens", tear: "a cover torn in two", flip: "a page turned over" }[motion]}`,
    seconds: 7,
    visual: {
      template: "paper", motion, kicker: "Sample", year: "1998", lines: ["Search was", "broken"],
      body: ["Pages ranked by word counts", "Anyone could game the list"],
      cover: { kicker: "1998", lines: ["Why was search", "so bad?"] }, start: 1.4,
    },
  })),
  {
    name: "stopmotion-street", label: "stopmotion · paper puppets on a drawn street", seconds: 9,
    visual: {
      template: "stopmotion", kicker: "Sample", heading: "Everyone is on the move", caption: "which means",
      actors: [
        { kind: "bus", from: 1, to: 0, cue: 0, lane: "back" },
        { kind: "car", from: 0, to: 1, cue: 0, colour: "teal" },
        { kind: "bicycle", from: 1, to: 0, cue: 1, lane: "middle" },
        { kind: "person", from: 0, to: 0.55, cue: 0, seconds: 6 },
        { kind: "person", action: "run", from: 1, to: 0, cue: 1, lane: "back" },
        { kind: "person", action: "wave", at: 0.8, facing: "left", cue: 0, colour: "ochre" },
        { kind: "person", action: "sign", sign: "Sample sign", at: 0.34, cue: 0, colour: "navy" },
      ],
    },
  },
  {
    name: "stopmotion-protest", label: "stopmotion · a crowd marches on the square", seconds: 12,
    visual: {
      template: "stopmotion", setting: "square", kicker: "Sample", heading: "The town said no",
      crowd: { count: 26, action: "march", signs: ["Save our water", "Not in our town", "Who pays the bill?", "Ask us first"], from: 0, to: 0.72, seconds: 6, cue: 0 },
      actors: [
        { kind: "person", action: "megaphone", at: 0.9, facing: "left", cue: 0, colour: "signal" },
        { kind: "person", action: "sign", sign: "Hands off", from: 0, to: 0.5, seconds: 5.5, cue: 0, colour: "ochre" },
        { kind: "person", action: "point", at: 0.97, facing: "left", cue: 2, lane: "middle", colour: "navy" },
      ],
    },
  },
  {
    name: "stopmotion-photo", label: "stopmotion · cut-outs over a duotone photograph", seconds: 9,
    visual: {
      template: "stopmotion", tone: "blue", caption: "the man who sold the canal",
      picture: { file: "content/images/suez/port-said.jpg", credit: "Port Said, photograph by Hippolyte Arnoux. Public domain" },
      actors: [
        { kind: "picture", picture: LESSEPS_CUT, action: "pop", at: 0.28, cue: 0 },
        { kind: "person", action: "sign", sign: "Dig it", at: 0.68, facing: "left", cue: 1, colour: "cream" },
        { kind: "person", action: "point", at: 0.84, facing: "left", cue: 1 },
        { kind: "person", action: "shrug", at: 0.52, cue: 2, lane: "middle", colour: "teal" },
        { kind: "person", action: "cheer", at: 0.42, cue: 2, lane: "back", colour: "ochre" },
        { kind: "car", from: 0, to: 1, cue: 2, lane: "middle", colour: "signal" },
      ],
    },
  },
  {
    name: "stopmotion-collage", label: "stopmotion · a photo cut-out crowd with placards", seconds: 9,
    visual: () => ({
      template: "stopmotion", tone: "blue", caption: "which means", picture: media("225c156b1a"),
      crowd: {
        count: 16, action: "stand", print: "mono", cue: 0,
        signs: ["Save our water", "Not in our town", "Who pays the bill?", "Ask us first", "Hands off"],
        pictures: ["9ea68370be", "5e0f3fee14", "6596797f60", "0b88caa502", "e57a8c7d4f", "1a37d4a448", "b19b836954"].map(cut),
      },
      actors: [
        { kind: "picture", picture: cut("0c1d19ff5a"), action: "drive", flip: true, from: 0, to: 1, seconds: 3.5, cue: 1, lane: "front", height: 300 },
        { kind: "picture", picture: cut("11aa6a0906"), action: "pump", at: 0.92, cue: 0, height: 560 },
        { kind: "picture", picture: cut("523fee2a38"), action: "pump", at: 0.06, cue: 1, height: 600, print: "duotone" },
      ],
    }),
  },
  {
    name: "stopmotion-traffic", label: "stopmotion · photo cut-out traffic and walkers", seconds: 9,
    visual: () => ({
      template: "stopmotion", tone: "red", caption: "every single morning", picture: media("225c156b1a"),
      actors: [
        { kind: "picture", picture: cut("29dd5ad3f0"), action: "drive", flip: true, from: 1, to: 0, seconds: 5, cue: 0, lane: "middle", height: 440 },
        { kind: "picture", picture: cut("33fac3140b"), action: "walk", print: "mono", from: 0, to: 0.5, seconds: 6, cue: 0, lane: "back", height: 760 },
        { kind: "picture", picture: cut("c8af499da7"), action: "drive", from: 0, to: 1, seconds: 3, cue: 1, lane: "front", height: 300 },
        { kind: "picture", picture: cut("a623d57768"), action: "drive", flip: true, from: 1, to: 0, seconds: 3, cue: 2, lane: "front", height: 300 },
      ],
    }),
  },
  {
    name: "stopmotion-footage", label: "stopmotion · a crowd cut from footage walks away to the hall", seconds: 9,
    visual: () => {
      const walker = moving("a5d49f109a");
      const hiker = moving("3150e83320");
      // Cut-outs from footage in the front row, where the steps show; photographs behind them.
      const crowd = [cut("9ea68370be"), cut("e57a8c7d4f"), { ...walker.picture, motion: walker.motion }, cut("b19b836954"), cut("1a37d4a448"), { ...hiker.picture, motion: hiker.motion }];
      return {
        template: "stopmotion", tone: "blue", caption: "which means", picture: media("225c156b1a"),
        crowd: { count: 16, action: "away", print: "mono", cue: 0, seconds: 9, signs: ["Save our water", "Not in our town", "Who pays the bill?", "Ask us first", "Hands off"], pictures: crowd },
        actors: [
          { kind: "picture", ...moving("61b071f502"), action: "drive", flip: true, from: 0, to: 1, seconds: 3.2, cue: 1, lane: "front", height: 300 },
          { kind: "picture", picture: cut("11aa6a0906"), action: "pump", at: 0.92, cue: 0, height: 560 },
        ],
      };
    },
  },
  {
    name: "stopmotion-footage-street", label: "stopmotion · a walker and a car cut from footage", seconds: 8,
    visual: () => ({
      template: "stopmotion", tone: "red", caption: "every single morning", picture: media("225c156b1a"),
      actors: [
        // Footage long enough to cross once without repeating a step (6.75 s of walking).
        { kind: "picture", ...moving("086c275703"), action: "walk", from: 0.08, to: 0.72, seconds: 6.5, cue: 0, lane: "front", height: 620, print: "mono" },
        { kind: "picture", ...moving("3150e83320"), action: "walk", flip: true, from: 0.62, to: 0.3, seconds: 6, cue: 0, lane: "back", height: 600, print: "mono" },
        { kind: "picture", ...moving("61b071f502"), action: "drive", flip: true, from: 0, to: 1, seconds: 3.2, cue: 1, lane: "front", height: 330 },
        { kind: "picture", ...moving("61b071f502"), action: "drive", flip: true, from: 1, to: 0, seconds: 2.6, cue: 3, lane: "back", height: 300, print: "mono" },
      ],
    }),
  },
  {
    name: "stopmotion-sky", label: "stopmotion · paper airliners among real clouds drifting past", seconds: 8,
    visual: () => ({
      template: "stopmotion", setting: "sky", caption: "an ordinary afternoon", clouds: CLOUDS(),
      actors: [
        { kind: "plane", from: 0, to: 1, altitude: 0.45, climb: 0.2, seconds: 7, cue: 0, lane: "middle", colour: "navy" },
        { kind: "plane", from: 1, to: 0, altitude: 0.8, seconds: 6, cue: 1, lane: "back", colour: "signal", trail: false },
      ],
    }),
  },
  {
    name: "stopmotion-airport", label: "stopmotion · an apron: parked jets, a taxiing one, a fuel truck, passengers", seconds: 9,
    visual: () => ({
      template: "stopmotion", setting: "airport", clouds: CLOUDS(),
      actors: [
        { kind: "plane", action: "stand", at: 0.25, lane: "back", colour: "teal" },
        { kind: "plane", action: "stand", at: 0.75, lane: "back", colour: "signal", facing: "left" },
        { kind: "plane", action: "drive", from: 0.05, to: 0.62, seconds: 8, cue: 0, lane: "middle", colour: "navy" },
        { kind: "truck", from: 1, to: 0, seconds: 4, cue: 2, lane: "front", colour: "ochre" },
        { kind: "person", action: "walk", from: 0.2, to: 0.45, cue: 0, lane: "front" },
      ],
    }),
  },
  {
    name: "stopmotion-apron", label: "stopmotion · photo cut-outs on an apron: a take-off, a fuel truck, a tug", seconds: 9,
    visual: () => ({
      // An empty runway: a take-off reads badly in front of a photographed airliner.
      template: "stopmotion", tone: "blue", picture: media("cdfa332ef7"), ground: "tarmac",
      actors: [
        { kind: "picture", picture: cut("2acd60ebf8"), action: "fly", from: 0.02, to: 1, altitude: 0, climb: 0.75, seconds: 7, cue: 0, lane: "middle", height: 230, print: "colour" },
        { kind: "picture", picture: cut("183edb501f"), action: "drive", from: 1, to: 0.35, seconds: 5, cue: 2, lane: "front", height: 270, print: "colour" },
        { kind: "picture", picture: cut("b342372437"), action: "drive", flip: true, from: 0, to: 0.3, seconds: 4, cue: 3, lane: "front", height: 230, print: "colour" },
      ],
    }),
  },
  {
    name: "stopmotion-sky-photo", label: "stopmotion · photo cut-out jets over a real cloud deck, clouds drifting past", seconds: 8,
    visual: () => ({
      template: "stopmotion", picture: media("3448e226a2"), tone: "natural", ground: "none", clouds: CLOUDS(),
      actors: [
        { kind: "picture", picture: cut("2acd60ebf8"), action: "fly", from: 0, to: 1, altitude: 0.72, seconds: 8, cue: 0, lane: "back", height: 150, print: "colour", trail: false },
        { kind: "picture", picture: cut("6a4157049b"), action: "fly", flip: true, from: 1, to: 0, altitude: 0.3, climb: 0.25, seconds: 7.5, cue: 0, lane: "front", height: 330, print: "colour" },
      ],
    }),
  },
  {
    name: "stopmotion-terminal", label: "stopmotion · a terminal: a crowd waiting, a traveller crossing", seconds: 8,
    visual: () => ({
      template: "stopmotion", tone: "sepia", picture: media("a05b141a25"), ground: "floor", caption: "waiting at the gate",
      // Travellers seen from behind, each once (the cheering cut-outs raise fists: a protest).
      crowd: { count: 7, action: "stand", pictures: ["399f0d6d0c", "e57a8c7d4f", "7685b9798e", "1a37d4a448", "5f6f7977d8", "b19b836954", "010b713031"].map(cut), print: "mono" },
      actors: [
        { kind: "picture", picture: cut("da60540de0"), action: "bob", at: 0.8, lane: "front", height: 600, print: "mono" },
        { kind: "picture", ...moving("086c275703"), action: "walk", from: 0.05, to: 0.6, seconds: 6.5, cue: 0, lane: "front", height: 620, print: "mono" },
      ],
    }),
  },
  {
    name: "counter", label: "counter · a number beside a field of icons", seconds: 8,
    visual: { template: "counter", kicker: "Sample", prefix: "About", value: 4000, label: "servers in one hall", perIcon: 50, iconLabel: "Each icon = 50 servers", icon: "computer", cue: 0, source: NOTE },
  },
  { name: "section", label: "section · locks that fill and drain, against a level canal", seconds: 12, visual: () => ({ ...suezVisual("section"), seaLabel: "Sea level" }) },
  { name: "kinetic", label: "kinetic · large type over a blocked channel", seconds: 8, visual: () => suezVisual("kinetic") },
  {
    name: "kinetic-press", label: "kinetic · on a newspaper page, with a picture", seconds: 8,
    visual: () => ({
      template: "kinetic", picture: media("e3d352ada1"),
      press: { masthead: "The Toolkit", section: "Chapter two", copy: "Every animation in this reel is drawn from parameters alone, so the same template serves any story." },
      lines: [{ text: "The cloud is someone else's computer.", highlight: "computer.", cue: 0 }],
    }),
  },
  {
    name: "statement", label: "statement · headline beside one large figure", seconds: 8,
    visual: {
      template: "statement", kicker: "Sample", headline: "One building, a town's worth of power",
      figure: { value: "40 MW", label: "sample figure", cue: 0 },
      details: [{ text: "Cooling runs day and night", cue: 1 }, { text: "Power arrives on its own line", cue: 2 }],
    },
  },
  {
    name: "conduit", label: "conduit · branching signal", seconds: 8,
    visual: { template: "conduit", mode: "branch", heading: "Where the signal goes", left: "One source", right: "Many receivers", before: "One link", after: "The route branches", cue: 1, source: "Illustration" },
  },
  {
    name: "units", label: "units · one tile per ship", seconds: 8,
    visual: { template: "units", heading: "A small fleet", total: 24, selected: 7, label: "ships in port", caption: "Each tile represents one ship.", source: "Example figures" },
  },
  {
    name: "ledger", label: "ledger · departure board", seconds: 8,
    visual: { template: "ledger", look: "board", heading: "Departure board", rows: [{ label: "Northbound", detail: "On time", cue: 0 }, { label: "Southbound", detail: "Delayed", cue: 1 }], source: "Illustrative schedule" },
  },
  {
    name: "morph", label: "morph · one pictogram turns into another", seconds: 8,
    visual: {
      template: "morph", kicker: "There is no cloud", from: { icon: "cloud", heading: "\u201cThe cloud\u201d" },
      to: { icon: "datacentre", heading: "is a building.", highlight: "building.", cue: 1 }, caption: "Concrete, steel, and a great deal of electricity.", lights: true,
    },
  },
  {
    name: "flow-night", label: "flow · a route through stops, night look", seconds: 9,
    visual: {
      template: "flow", kicker: "Where your photo goes", heading: "One tap. Four stops.",
      stops: [{ label: "Your phone", icon: "phone", cue: 0 }, { label: "Cell tower", icon: "tower", cue: 1 }, { label: "Internet exchange", icon: "server", cue: 2 }, { label: "Data centre", icon: "datacentre", cue: 3 }],
    },
  },
  {
    name: "flow-paper", label: "flow · paper look", seconds: 9,
    visual: {
      template: "flow", kicker: "Where the power comes from", heading: "From the sun to a server", look: "paper",
      stops: [{ label: "Solar farm", icon: "sun", cue: 0 }, { label: "Power line", icon: "lightning", cue: 1 }, { label: "Batteries", icon: "battery", cue: 2 }, { label: "Servers", icon: "server", cue: 3 }],
    },
  },
  {
    name: "sketch", label: "sketch · hand-drawn diagram with flowing dots", seconds: 10,
    visual: {
      template: "sketch", kicker: "Inside the building", heading: "How a data hall keeps cool",
      parts: [{ label: "Cooling unit", icon: "fan", cue: 0 }, { label: "Servers", icon: "server", cue: 0 }, { label: "Cooling tower", icon: "factory", cue: 1 }],
      links: [{ from: 0, to: 1, label: "Cold air", tone: "cold", cue: 1 }, { from: 1, to: 2, label: "Hot water", tone: "hot", cue: 2 }, { from: 2, to: 0, label: "Chilled water", tone: "cold", cue: 3 }],
    },
  },
  { name: "hall-racks", label: "hall · 3D flight over server racks", seconds: 9, visual: { template: "hall", kicker: "Ashburn, Virginia", heading: "Rows upon rows of computers", units: "racks", tag: "Your photos, somewhere here", cue: 3 } },
  { name: "hall-containers", label: "hall · containers", seconds: 9, visual: { template: "hall", kicker: "A container port", heading: "Stacked boxes, as far as you can see", units: "containers", tag: "One of thousands", cue: 3 } },
  { name: "hall-panels", label: "hall · solar panels", seconds: 9, visual: { template: "hall", kicker: "A solar farm", heading: "Panels to the horizon", units: "panels", tag: "One panel", cue: 3 } },
  {
    name: "brand-light", label: "brand · a logo on a paper page", seconds: 7,
    visual: async () => {
      const logo = media("342c78aa40");
      return { template: "brand", picture: logo, name: "Google", sub: "Sample line under the name", frame: await frameColour(dataDir, `library/${logo.file}`), cue: 0 };
    },
  },
  {
    name: "brand-dark", label: "brand · dark card, name strip for an icon logo", seconds: 7,
    visual: async () => {
      const logo = media("e06c3cc9ab");
      return { template: "brand", picture: logo, name: "Facebook", showName: true, card: "dark", frame: await frameColour(dataDir, `library/${logo.file}`), cue: 0 };
    },
  },
  { name: "clip", label: "clip · stock footage fitted to the frame", seconds: 6, visual: () => footage("dc8c144ca1", 1) },
  {
    name: "overlay-callout", label: "callout · torn label over footage", seconds: 7,
    visual: () => ({ ...footage("3dacaf5dc9", 0.5), overlay: { template: "callout", kicker: "At sea", title: "A container ship", sub: "Sample label over stock footage", corner: "top-left", cue: 0 } }),
  },
  {
    name: "overlay-stat", label: "stat · one figure over footage", seconds: 7,
    visual: () => ({ ...footage("0927807694", 0), overlay: { template: "stat", kicker: "Sample", figure: "100,000", caption: "servers in one building (sample figure)", corner: "bottom-left", cue: 0 } }),
  },
  {
    name: "overlay-trace", label: "trace · a line drawn round the object", seconds: 7,
    visual: async () => ({
      ...footage(COURTHOUSE.source, COURTHOUSE.start),
      overlay: { template: "trace", outline: (await outlineOf(media(COURTHOUSE.source).file, COURTHOUSE.start)).outline, kicker: "Sample", title: COURTHOUSE.title, cue: 1 },
    }),
  },
  {
    name: "overlay-card-clipping", label: "card · a document with a highlighter laid over footage", seconds: 10,
    visual: () => ({
      ...footage(COURTHOUSE.source, COURTHOUSE.start),
      overlay: {
        template: "inset", scale: 0.62,
        visual: {
          template: "clipping", source: "Court filing", date: "Sample", headline: "The court rules on the case",
          paragraphs: ["The judge said the ruling stood, and that the appeal had been refused after a short hearing."],
          marks: [{ text: "the appeal had been refused", cue: 1 }],
        },
      },
    }),
  },
  {
    name: "overlay-card-gap", label: "card · short footage, an animation fills the rest", seconds: 11,
    visual: () => ({
      ...footage(COURTHOUSE.source, COURTHOUSE.start, { end: 3.5, fill: true }),
      overlay: {
        template: "inset", scale: 0.62, start: 5,
        visual: { template: "statement", kicker: "Sample", headline: "The footage ends, the story goes on", details: [{ text: "An animation takes over", cue: 3 }], figure: { value: "10 s", label: "of footage, 25 s of story", cue: 3 } },
      },
    }),
  },
  { name: "overlay-highlight", label: "mark · highlight", seconds: 7, visual: mark("highlight", COURTHOUSE) },
  { name: "overlay-ring", label: "mark · ring", seconds: 7, visual: mark("ring", COURTHOUSE) },
  { name: "overlay-arrow", label: "mark · arrow", seconds: 7, visual: mark("arrow", THERMOMETER) },
  { name: "overlay-pulse", label: "mark · pulse", seconds: 7, visual: mark("pulse", THERMOMETER) },
  {
    name: "overlay-logo", label: "logo · a company's logo over footage", seconds: 7,
    visual: async () => {
      const logo = media("2051d76882");
      return { ...footage("09e62ae153", 1), overlay: { template: "logo", picture: logo, name: "Amazon Web Services", frame: await frameColour(dataDir, `library/${logo.file}`), corner: "top-right", cue: 0 } };
    },
  },
  ...aviationScenes(media),
  {
    name: "outro", label: "outro · the closing card", seconds: 7,
    visual: () => ({ template: "outro", kicker: "Animation toolkit", title: "Everything we can draw", note: "Samples on licensed pictures and footage", picture: media("1d21d943d2") }),
  },
];

// Every template must appear: a new one is reported until it has a segment.
const drawn = new Set<string>();
const renderer = new ClipRenderer(new PlaywrightSceneRenderer(dataDir), dataDir);
const reel = process.argv.find((arg) => arg.startsWith("--reel="))?.slice("--reel=".length);
const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
if (reel !== undefined && (!/^[a-z0-9-]+$/.test(reel) || !wanted.length)) {
  console.error("--reel takes a name of lower-case letters, digits and dashes, and needs segments to join.");
  process.exit(1);
}
const unknown = wanted.filter((name) => !segments.some((s) => s.name === name));
if (unknown.length) {
  console.error(`No such segments: ${unknown.join(", ")}`);
  process.exit(1);
}
const partPath = (name: string) => join(partsDir, `${name}.mp4`);

async function renderSegment(segment: Segment) {
  const destination = partPath(segment.name);
  if (existsSync(destination) && !wanted.includes(segment.name)) {
    try {
      for (const id of JSON.parse(readFileSync(`${destination}.json`, "utf8")) as string[]) drawn.add(id);
    } catch {}
    return;
  }
  const raw = join(partsDir, `${segment.name}.raw.mp4`);
  const started = Date.now();
  const visual = visualSchema.parse(typeof segment.visual === "function" ? await segment.visual() : segment.visual) as Visual;
  const templates = [visual.template, ...(visual.template === "clip" && visual.overlay ? [visual.overlay.template] : [])];
  for (const id of templates) drawn.add(id);
  await renderer.render({ visual, cues: CUES, frames: segment.seconds * FPS, fps: FPS, ...SIZE }, raw);
  await tag(segment, raw, destination);
  writeFileSync(`${destination}.json`, JSON.stringify(templates));
  rmSync(raw, { force: true });
  console.log(`${segment.name}: ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

/** Puts the segment's name in the top-right corner and encodes every part the same way. */
async function tag(segment: Segment, raw: string, destination: string) {
  const args = ["-y", "-v", "error", "-i", raw];
  let graph = "[0:v]format=yuv420p[v]";
  if (segment.label) {
    const index = segments.indexOf(segment);
    const text = `${String(index).padStart(2, "0")}  ${segment.label}`.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
    const width = Math.round(text.length * 13.5 + 48);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE.width}" height="${SIZE.height}">
      <rect x="${SIZE.width - width - 28}" y="24" width="${width}" height="44" rx="22" fill="#111111" fill-opacity="0.78"/>
      <text x="${SIZE.width - width / 2 - 28}" y="53" text-anchor="middle" font-family="Inter, Helvetica, Arial, sans-serif" font-size="22" font-weight="600" fill="#ffffff">${text}</text>
    </svg>`;
    const png = join(partsDir, `${segment.name}.tag.png`);
    await sharp(Buffer.from(svg)).png().toFile(png);
    args.push("-i", png);
    graph = "[0:v][1:v]overlay=0:0,format=yuv420p[v]";
  }
  await runTool("ffmpeg", [
    ...args, "-filter_complex", graph, "-map", "[v]", "-r", String(FPS),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "17",
    "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
    "-f", "mp4", destination,
  ], undefined, 600_000);
  rmSync(join(partsDir, `${segment.name}.tag.png`), { force: true });
}

const queue = segments.filter((s) => !wanted.length || wanted.includes(s.name));
const failed: string[] = [];
await Promise.all(
  Array.from({ length: WORKERS }, async () => {
    for (let segment = queue.shift(); segment; segment = queue.shift()) {
      try {
        await renderSegment(segment);
      } catch (error) {
        failed.push(segment.name);
        console.error(`${segment.name} failed: ${error instanceof Error ? error.message : error}`);
      }
    }
  }),
);
if (failed.length) {
  console.error(`Not joined; failed: ${failed.join(", ")}`);
  process.exit(1);
}

if (reel) {
  // The named segments only, in the order given.
  const chosen = wanted.map((name) => segments.find((s) => s.name === name)!);
  const list = join(partsDir, `${reel}.txt`);
  const destination = join(dataDir, "samples", `${reel}.mp4`);
  writeFileSync(list, chosen.map((s) => `file '${partPath(s.name).replaceAll("\\", "/").replaceAll("'", "'\\''")}'`).join("\n"));
  await runTool("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", destination], undefined, 600_000);
  const total = chosen.reduce((sum, s) => sum + s.seconds, 0);
  console.log(`Reel: ${destination} (${chosen.length} segments, ${Math.floor(total / 60)} min ${total % 60} s)`);
  process.exit(0);
}

const ready = segments.filter((s) => existsSync(partPath(s.name)));
if (ready.length === segments.length) {
  const list = join(partsDir, "list.txt");
  writeFileSync(list, ready.map((s) => `file '${partPath(s.name).replaceAll("\\", "/").replaceAll("'", "'\\''")}'`).join("\n"));
  await runTool("ffmpeg", ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", output], undefined, 600_000);
  const total = segments.reduce((sum, s) => sum + s.seconds, 0);
  console.log(`Showreel: ${output} (${segments.length} segments, ${Math.floor(total / 60)} min ${total % 60} s)`);
} else {
  console.log(`Parts in ${partsDir}: ${ready.length} of ${segments.length}. Run with no arguments to join them.`);
}
const absent = Object.keys(TEMPLATES).filter((id) => !drawn.has(id));
if (absent.length && !wanted.length) console.warn(`No segment shows these templates yet: ${absent.join(", ")}`);
