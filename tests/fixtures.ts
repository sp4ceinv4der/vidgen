// One example of every web template (footage is covered by media.test.ts), with content unrelated to any shipped documentary.
import { visualSchema, type TemplateId, type Visual } from "../src/render/templates.ts";

const picture = { file: "content/images/suez/kantara.jpg", credit: "Test credit" };

const examples: Record<Exclude<TemplateId, "clip">, object> = {
  title: { kicker: "Kicker", title: "A test headline", highlight: "headline", subtitle: "A subtitle", image: picture },
  photo: { slides: [{ image: picture, layout: "print", year: "1900", caption: "A caption", kicker: "Kicker" }] },
  map: {
    heading: "A test map",
    camera: [{ center: [20, 10], zoom: 1 }],
    countries: [{ name: "Brazil", cue: 0, label: "Brazil" }],
    routes: [{ label: "A route", tone: "signal", cue: 0, ship: true, points: [[-30, -10], [-10, -25], [5, -35]] }],
    places: [{ label: "A place", at: [30, 0], cue: 0 }],
    stat: { value: 12, unit: "km", label: "a figure", cue: 0 },
  },
  timeline: {
    heading: "A test timeline",
    from: 1900,
    to: 1950,
    events: [{ year: 1910, title: "First", label: "Something happened.", cue: 0 }],
    period: { from: 1920, to: 1935, label: "Period", cue: 1 },
  },
  bars: { heading: "A test chart", unit: "units", bars: [{ label: "A", value: 2, cue: 0 }, { label: "B", value: 3.5, cue: 1 }] },
  compare: { heading: "A test comparison", unit: "units", sides: [{ label: "Then", value: 12, cue: 0 }, { label: "Now", value: 40, cue: 1 }] },
  line: {
    heading: "A test line",
    unit: "units",
    scale: "morph",
    morphCue: 1,
    points: [{ x: 1990, value: 10 }, { x: 2000, value: 1000 }, { x: 2010, value: 100000 }],
    notes: [{ x: 2000, label: "A note", cue: 0 }],
  },
  race: {
    heading: "A test race",
    unit: "units",
    steps: [
      { label: "1990", cue: 0, values: [{ name: "A", value: 5 }, { name: "B", value: 3 }] },
      { label: "2000", cue: 1, values: [{ name: "A", value: 6 }, { name: "B", value: 30 }] },
    ],
  },
  network: { heading: "A test network", stages: [{ label: "Few", value: 4, cue: 0 }, { label: "Many", value: 4000, cue: 1 }] },
  globe: {
    heading: "A test globe",
    places: [{ label: "A", lon: 10, lat: 20, cue: 0 }, { label: "B", lon: -70, lat: 40, cue: 1 }],
    links: [{ from: 0, to: 1 }],
  },
  search: { query: "a test query", results: [{ site: "example.org", title: "First", snippet: "Snippet", cue: 0 }, { site: "example.net", title: "Second", snippet: "Snippet" }] },
  portrait: { name: "A name", lines: [{ text: "A good idea", cue: 0 }], picture: picture, mood: "idea", cue: 0 },
  place: { label: "A place", sub: "A region", picture: picture, focus: { x: 0.5, y: 0.5 }, zoom: 2, cue: 0 },
  clipping: {
    kicker: "Kicker",
    source: "Official statement",
    date: "12 March",
    headline: "A statement about a test",
    paragraphs: ["The first paragraph says that something small happened on a Friday.", "The second paragraph says that nobody expected it, and that the cause is still unknown."],
    marks: [{ text: "something small happened", cue: 0 }, { text: "the cause is still unknown", cue: 1 }],
  },
  outline: { kicker: "Kicker", label: "A test object", sub: "What it does", picture: picture, box: [0.3, 0.25, 0.7, 0.75], callouts: [{ label: "A part", at: { x: 0.4, y: 0.4 }, cue: 1 }], cue: 0 },
  unfold: { lines: ["A test"], body: ["A short line"], cue: 0 },
  stopmotion: { actors: [{ kind: "person", from: 0, to: 1, cue: 0 }, { kind: "car", from: 1, to: 0, cue: 1 }], caption: "A caption" },
  paper: { motion: "fold", lines: ["A test"], body: ["A short line"], cover: { lines: ["A cover"] }, cue: 1 },
  callout: { kicker: "Kicker", title: "A place name", sub: "A short line", cue: 0 },
  logo: { picture, name: "A company", kicker: "Kicker", frame: "#2a6fdb", cue: 0 },
  brand: { picture, name: "A company", sub: "What it did", frame: "#2a6fdb", cue: 0 },
  mark: { style: "ring", box: [0.3, 0.25, 0.7, 0.75], outline: Array.from({ length: 24 }, (_, i): [number, number] => [0.5 + 0.2 * Math.cos((i / 24) * 6.283), 0.5 + 0.25 * Math.sin((i / 24) * 6.283)]), title: "The object", cue: 0 },
  cutaway: { cover: "Enclosure", board: "Processor board", ports: "Connectors", cue: 1 },
  relay: { sender: "Origin", hub: "Relay", receivers: [{ device: "phone", label: "App" }, { device: "display", label: "Board" }] },
  conduit: { mode: "branch", heading: "Where the signal goes", left: "One source", right: "Many receivers", before: "One link", after: "The route branches", cue: 1, source: "Illustration" },
  units: { heading: "A small fleet", total: 24, selected: 7, label: "ships in port", caption: "Each tile represents one ship.", source: "Example figures" },
  ledger: { look: "board", heading: "Departure board", rows: [{ label: "Northbound", detail: "On time", cue: 0 }, { label: "Southbound", detail: "Delayed", cue: 1 }], source: "Illustrative schedule" },
  morph: { kicker: "Kicker", from: { icon: "cloud", heading: "A first idea" }, to: { icon: "building", heading: "is a second one", highlight: "second", cue: 1 }, caption: "A caption under the picture", lights: true },
  flow: {
    kicker: "Kicker",
    heading: "A test route",
    stops: [{ label: "First stop", icon: "phone", cue: 0 }, { label: "Second stop", icon: "tower" }, { label: "Third stop", icon: "datacentre", cue: 1 }],
  },
  sketch: {
    heading: "A test diagram",
    parts: [{ label: "A part", icon: "fan" }, { label: "Another part", icon: "server" }, { label: "A third part", icon: "drop" }],
    links: [{ from: 0, to: 1, label: "Cold", tone: "cold", cue: 0 }, { from: 1, to: 2, label: "Warm", tone: "hot" }, { from: 2, to: 0, label: "Back again", cue: 1 }],
  },
  hall: { kicker: "Kicker", heading: "A test hall", units: "racks", tag: "One of them", cue: 1 },
  trace: { outline: Array.from({ length: 24 }, (_, i): [number, number] => [0.5 + 0.2 * Math.cos((i / 24) * 6.283), 0.5 + 0.25 * Math.sin((i / 24) * 6.283)]), title: "The object", cue: 0 },
  stat: { kicker: "Kicker", figure: "176 TWh", caption: "A short caption", cue: 0 },
  artifact: { lines: ["A test"], picture: picture, specs: [{ text: "A short spec", cue: 0 }], cue: 0 },
  counter: { kicker: "Kicker", value: 5000, label: "things", perIcon: 100, iconLabel: "Each icon = 100", cue: 0 },
  section: {
    heading: "A test diagram",
    lockLabel: "With steps",
    levelLabel: "Level",
    startLabel: "Here",
    endLabel: "There",
    cue: 1,
    note: "Schematic",
  },
  outro: { kicker: "The end", title: "A test documentary about a long subject", note: "Sources are listed in the description" },
  kinetic: { lines: [{ text: "Words arrive one by one.", cue: 0, highlight: "one by one." }], motif: "narrows" },
  statement: {
    kicker: "Kicker",
    headline: "A test statement",
    figure: { value: "7", label: "things", cue: 1 },
    details: [{ text: "A supporting point", cue: 0 }],
  },
};

/** Cases that once ran out of the frame or collided, drawn with everything a produced card gets. */
const press = { masthead: "A test documentary", section: "A chapter", copy: "Words of the narration. ".repeat(20) };
export const stress = (
  [
    {
      template: "stopmotion", picture, ground: "tarmac", windowTrack: "left",
      actors: [{
        kind: "picture", picture: { file: "content/images/web/imp-1969.png", credit: "Test credit", cutout: true },
        action: "stand", height: 450, print: "silhouette", lane: "middle",
      }],
    },
    {
      template: "ledger", look: "paper", heading: "What would establish that a test took place?",
      rows: [
        { label: "Equipment compatibility", detail: "An independent report covering both systems" },
        { label: "Date of approval", detail: "The original dated record" },
        { label: "Later checks", detail: "An inspection after installation" },
        { label: "Open questions", detail: "Who reviewed the results?" },
      ], source: "Example",
    },
    {
      template: "units", heading: "Facilities open during the holiday", total: 1200, selected: 1111,
      label: "facilities reported as open", caption: "Each square represents one facility in this example.", source: "Example",
    },
    {
      template: "conduit", mode: "splice", look: "paper", heading: "Changing one connection in a larger system",
      left: "The original installation", right: "New equipment",
      before: "Each section can work independently", after: "The connection between the two still needs to be tested", source: "Illustration",
    },
    { template: "statement", kicker: "2011", headline: "A long earthquake name", figure: { value: "9.0–9.1", label: "Magnitude", cue: 0 }, details: [], press },
    { template: "statement", kicker: "Case", headline: "Courts disagreed on jurisdiction", figure: { value: "Not final", label: "Appeal ruling", cue: 0 }, details: [] },
    {
      template: "kinetic",
      kicker: "A kicker",
      lines: [{ text: "A first line that is long enough to wrap beside a picture." }, { text: "Then the surprise arrives." }],
      picture,
      press,
    },
    {
      template: "map",
      heading: "Two places close together",
      camera: [{ center: [90, 20], zoom: 1.2 }],
      countries: [{ name: "China", cue: 0, label: "Digital Silk Road" }],
      places: [{ label: "The first of two places", at: [121, 24], cue: 0 }, { label: "The second one", at: [122, 25], cue: 0 }],
    },
  ] as const
).map((v) => visualSchema.parse(v));

export const fixtures = Object.entries(examples).map(([template, params]) => visualSchema.parse({ template, ...params }));

export const fixture = <Id extends Exclude<TemplateId, "clip">>(id: Id) =>
  fixtures.find((v) => v.template === id) as Extract<Visual, { template: Id }>;
