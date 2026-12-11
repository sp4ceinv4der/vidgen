// Renders short sample clips of the newer templates, with ILLUSTRATIVE data (not verified facts),
// to documentary-data/samples/templates/. Usage: node scripts/render-samples.ts [template ...]
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PlaywrightSceneRenderer } from "../src/render/renderer.ts";
import { visualSchema, type Visual } from "../src/render/templates.ts";
import { resolveDataDir } from "../src/paths.ts";

const NOTE = "SAMPLE DATA: illustrative numbers for a template test, not verified facts";
const cues = { 0: 1.2, 1: 3, 2: 5, 3: 7, 4: 9 };

const samples: Record<string, { seconds: number; visual: object }> = {
  line: {
    seconds: 13,
    visual: {
      template: "line", kicker: "Growth", heading: "Slow, then all at once", unit: "Internet users", scale: "morph", morphCue: 3, source: NOTE,
      points: [[1991, 1e3], [1993, 3e4], [1995, 1.6e7], [1998, 1.5e8], [2000, 4e8], [2005, 1e9], [2010, 2e9], [2015, 3.2e9], [2020, 4.6e9]].map(([x, value]) => ({ x, value })),
      notes: [{ x: 2005, label: "A billion people online", cue: 2 }, { x: 1995, label: "The browser era begins", cue: 3 }],
    },
  },
  race: {
    seconds: 12,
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
  network: {
    seconds: 11,
    visual: {
      template: "network", kicker: "Exponential", heading: "From four computers to a planet", source: NOTE,
      stages: [{ label: "Hosts connected, early years", value: 4, cue: 0 }, { label: "Hosts, a decade later", value: 100000, cue: 1 }, { label: "Hosts today", value: 5000000000, cue: 3 }],
    },
  },
  globe: {
    seconds: 12,
    visual: {
      template: "globe", kicker: "Connections", heading: "The network crosses the oceans", source: NOTE,
      places: [{ label: "California", lon: -122, lat: 37, cue: 0 }, { label: "London", lon: 0, lat: 51.5, cue: 1 }, { label: "Mumbai", lon: 72.9, lat: 19, cue: 2 }, { label: "Tokyo", lon: 139.7, lat: 35.7, cue: 3 }],
      links: [{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 2, to: 3 }],
    },
  },
  search: {
    seconds: 9,
    visual: {
      template: "search", kicker: "A question typed in 1998", query: "how do i find anything on the web", source: NOTE,
      results: [
        { site: "example-directory.org", title: "A hand-made directory of websites", snippet: "Sites sorted by editors into folders, updated weekly", cue: 1 },
        { site: "example-index.net", title: "Ten thousand pages that mention your words", snippet: "Ranked by how often the words appear on each page", cue: 2 },
        { site: "example-links.com", title: "The page everyone else links to", snippet: "Ranked by who links to it, not by what it says", cue: 3, highlight: true },
      ],
    },
  },
};

// A cut-out of the public-domain portrait content/images/suez/lesseps.jpg (made with the app's
// cut-out model), stored in the library under its content hash like any library picture.
const cutSource = join(resolveDataDir(), "samples", "portrait", "lesseps-cut.png");
let cutFile = "";
try {
  const hash = createHash("sha256").update(readFileSync(cutSource)).digest("hex");
  mkdirSync(join(resolveDataDir(), "library", "media"), { recursive: true });
  copyFileSync(cutSource, join(resolveDataDir(), "library", "media", `${hash}.png`));
  cutFile = `media/${hash}.png`;
} catch {}
const PRINT = { file: "content/images/suez/lesseps.jpg", credit: "Nadar, Rijksmuseum, CC0" };
const CUT = { file: cutFile, credit: "Nadar, Rijksmuseum, CC0", cutout: true };
const portrait = (mood: string, line: string, picture: object = CUT) => ({
  seconds: 7,
  visual: { template: "portrait", kicker: "Sample", name: "Ferdinand de Lesseps", mood, cue: 1, lines: [{ text: line, cue: 0 }], picture },
});
Object.assign(samples, {
  unfold: {
    seconds: 9,
    visual: { template: "unfold", kicker: "Sample", year: "1998", lines: ["Search was", "broken"], body: ["Pages ranked by word counts", "Anyone could game the list"], start: 2.6 },
  },
  "artifact-pc": {
    seconds: 8,
    visual: { template: "artifact", kicker: "1981", year: "1981", lines: ["The IBM PC"], block: "blue", cue: 0, specs: [{ text: "Intel 8088 processor, 4.77 MHz", cue: 1 }, { text: "Sold with two floppy disk drives", cue: 1 }], picture: { file: "content/images/web/ibm-pc-1981.png", credit: "IBM PC 5150, photo by Marcin Wichary. CC BY 2.0", cutout: true } },
  },
  "artifact-imp": {
    seconds: 8,
    visual: { template: "artifact", kicker: "1969", year: "1969", lines: ["The first", "router"], block: "yellow", cue: 0, specs: [{ text: "BBN Interface Message Processor", cue: 1 }], picture: { file: "content/images/web/imp-1969.png", credit: "BBN IMP at UCLA, photo by Steve Jurvetson. CC BY 2.0", cutout: true } },
  },
  "artifact-eniac": {
    seconds: 8,
    visual: { template: "artifact", kicker: "1946", year: "1946", lines: ["A computer", "the size of a room"], block: "coral", cue: 0, specs: [{ text: "ENIAC: about 18,000 vacuum tubes", cue: 1 }], picture: { file: "content/images/web/eniac-1946.jpg", credit: "ENIAC, U.S. Army photo. Public domain" } },
  },
  "portrait-idea": portrait("idea", "Then came the idea"),
  "portrait-confusion": portrait("confusion", "Nobody understood the plan"),
  "portrait-shock": portrait("shock", "And then the news arrived"),
  "portrait-thinking": portrait("thinking", "He had to think it through"),
  "portrait-anger": portrait("anger", "The delays made him furious"),
  "portrait-money": portrait("money", "The shares sold in days"),
  "portrait-print-idea": portrait("idea", "Then came the idea", PRINT),
  place: {
    seconds: 8,
    visual: { template: "place", kicker: "Sample", label: "Port Said", sub: "Where the canal meets the sea", cue: 1, focus: { x: 0.83, y: 0.72 }, zoom: 2.4, picture: { file: "content/images/suez/port-said.jpg", credit: "Hippolyte Arnoux, public domain" } },
  },
});

const dir = join(resolveDataDir(), "samples", "templates");
mkdirSync(dir, { recursive: true });
const wanted = process.argv.slice(2);
const renderer = new PlaywrightSceneRenderer();
for (const [name, { seconds, visual }] of Object.entries(samples)) {
  if (wanted.length && !wanted.includes(name)) continue;
  const parsed = visualSchema.parse(visual) as Visual;
  const fps = 25;
  const destination = join(dir, `${name}.mp4`);
  const started = Date.now();
  await renderer.render({ visual: parsed, cues, frames: seconds * fps, fps, width: 1280, height: 720 }, destination);
  console.log(`${name}: ${destination} (${((Date.now() - started) / 1000).toFixed(0)} s)`);
}
