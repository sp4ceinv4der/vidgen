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
