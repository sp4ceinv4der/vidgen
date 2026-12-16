// Turns what the planner proposed into visuals that are safe to render: parameters that fit the
// template, cues that exist, numbers that are in the script, and routes that stay at sea.
import { cuesIn, visualSchema, type Visual } from "../render/templates.ts";
import { landCrossings } from "../render/map.ts";

/** Templates the planner may fill. compare, counter and section draw ships and canals only. */
export const PLANNABLE = [
  "title", "map", "timeline", "bars", "statement", "kinetic", "portrait", "brand", "line", "counter", "network", "globe", "unfold", "place",
  "flow", "sketch", "morph", "hall", "paper", "stopmotion", "clipping", "outline", "conduit", "units", "ledger",
] as const;

/** Cards that show a real person or a company: the planner names them, and the picture is found afterwards. */
export const FIGURES = { portrait: "person", brand: "company", place: "place", outline: "object" } as const;
/** Stands in for the picture until it is found; never rendered. */
export const PENDING_PICTURE = { file: `media/${"0".repeat(64)}.png`, credit: "Not found yet" };

export function clip(text: string, length: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= length) return clean;
  const cut = clean.slice(0, length - 1);
  return `${cut.slice(0, cut.lastIndexOf(" ") > length / 2 ? cut.lastIndexOf(" ") : cut.length)}…`;
}

/** A plain typographic card, used when nothing better is available. */
export function textCard(chapter: string, line: string): Visual {
  return visualSchema.parse({ template: "kinetic", kicker: clip(chapter, 48), lines: [{ text: clip(line, 80) }] });
}

function clampCues(value: unknown, highest: number): unknown {
  if (Array.isArray(value)) return value.map((child) => clampCues(child, highest));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      key === "cue" && typeof child === "number"
        ? Math.max(0, Math.min(highest, Math.round(child)))
        : clampCues(child, highest),
    ]),
  );
}

const digits = (text: string) => text.replace(/(\d)[,  ](?=\d{3}\b)/g, "$1").match(/\d+(?:\.\d+)?/g) ?? [];

const SCALES: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9, bn: 1e9, trillion: 1e12 };

/** "1.7 million" also supports 1700000. */
function writtenOut(text: string): string[] {
  const plain = text.replace(/(\d),(?=\d{3}\b)/g, "$1");
  return [...plain.matchAll(/(\d+(?:\.\d+)?)[\s-]*(thousand|million|billion|bn|trillion)\b/gi)].map(([, amount, scale]) =>
    String(Number((Number(amount) * SCALES[scale!.toLowerCase()]!).toPrecision(15))),
  );
}

/** Whether every number in `shown` is stated in `material`; false when it has none. */
export function figuresMatch(shown: string, material: string): boolean {
  const known = new Set([...digits(material), ...writtenOut(material)]);
  const numbers = digits(shown);
  return numbers.length > 0 && numbers.every((n) => known.has(n));
}

/** The figures a visual puts on screen as claims. Coordinates, cues and scales are not claims. */
function claimedNumbers(visual: Visual): string[] {
  switch (visual.template) {
    case "bars":
      return visual.bars.map((b) => String(b.value));
    case "timeline":
      return visual.events.map((e) => String(Math.abs(e.year)));
    case "statement":
      return digits([visual.figure.value, ...visual.details.map((d) => d.text), visual.headline].join(" "));
    case "map":
      return visual.stat ? [String(visual.stat.value)] : [];
    case "line":
      return visual.points.map((p) => String(p.value));
    case "counter":
      return [String(visual.value)];
    case "network":
      return visual.stages.map((s) => String(s.value));
    case "kinetic":
      return digits(visual.lines.map((l) => l.text).join(" "));
    case "title":
      return digits([visual.title, visual.subtitle ?? ""].join(" "));
    case "units":
      return [
        String(visual.total), ...(visual.selected === undefined ? [] : [String(visual.selected)]),
        ...digits([visual.heading, visual.label, visual.caption].join(" ")),
      ];
    case "conduit":
      return digits([visual.heading, visual.left, visual.right, visual.before, visual.after].join(" "));
    case "ledger":
      return digits([visual.heading, ...visual.rows.flatMap((r) => [r.label, r.detail])].join(" "));
    case "morph":
      return digits([visual.from.heading, visual.to.heading, visual.caption ?? ""].join(" "));
    case "flow":
      return digits([visual.heading, ...visual.stops.map((s) => s.label)].join(" "));
    case "sketch":
      return digits([visual.heading, ...visual.parts.map((p) => p.label), ...visual.links.map((l) => l.label ?? "")].join(" "));
    case "hall":
      return digits([visual.heading, visual.tag ?? ""].join(" "));
    case "paper":
      return digits([...visual.lines, ...visual.body, ...(visual.cover?.lines ?? [])].join(" "));
    case "clipping":
      return digits([visual.headline, visual.date ?? "", ...visual.paragraphs].join(" "));
    case "outline":
      return digits([visual.label, visual.sub ?? "", ...visual.callouts.map((c) => c.label)].join(" "));
    case "stopmotion":
      return digits([visual.heading ?? "", visual.caption ?? "", ...visual.actors.map((a) => a.sign ?? "")].join(" "));
    default:
      return [];
  }
}

export interface Proposal {
  template: string;
  /** The template's parameters as JSON. */
  json: string;
}

/**
 * The proposed visual, or the reason it cannot be used. `material` is the narration and facts
 * of the chapter: a figure shown on screen has to appear there.
 */
export function checkVisual(
  proposal: Proposal,
  sentences: number,
  material: string,
): { visual: Visual } | { problem: string } {
  if (!(PLANNABLE as readonly string[]).includes(proposal.template)) {
    return { problem: `${proposal.template} is not a template the planner may use` };
  }
  let params: Record<string, unknown>;
  try {
    params = JSON.parse(proposal.json) as Record<string, unknown>;
  } catch {
    return { problem: "the parameters were not valid JSON" };
  }
  // Pictures only come from the media library, and generated cards have none.
  delete params.image;
  const figure = proposal.template in FIGURES;
  // The one motif draws ships in a canal.
  delete params.motif;
  // Added when the video is produced, from what is really in it.
  delete params.press;
  delete params.picture;
  // The subject's edge is found on the picture itself, never written by the model.
  delete params.outline;
  // Photo cut-outs in a stop-motion scene come from the library too; drawn puppets need none.
  if (proposal.template === "stopmotion" && Array.isArray(params.actors)) {
    params.actors = (params.actors as Record<string, unknown>[])
      .filter((actor) => actor?.kind !== "picture")
      .map(({ picture: _, motion: __, ...actor }) => actor);
  }
  if (proposal.template === "stopmotion" && params.crowd && typeof params.crowd === "object") {
    delete (params.crowd as Record<string, unknown>).pictures;
  }
  // A portrait or logo card is found by name once the plan is made; the schema needs a stand-in now.
  if (figure) params.picture = PENDING_PICTURE;
  const parsed = visualSchema.safeParse(clampCues({ ...params, template: proposal.template }, sentences - 1));
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    return { problem: `${issue.path.join(".")}: ${issue.message}` };
  }
  const visual = parsed.data;
  if (cuesIn(visual).some((cue) => cue >= sentences)) return { problem: "a cue has no sentence" };

  if (visual.template === "clipping") {
    // A highlight has to land on words the page really has.
    const flat = visual.paragraphs.join("\n").toLowerCase();
    const lost = visual.marks.find((m) => !flat.includes(m.text.toLowerCase()));
    if (lost) return { problem: `marks: "${lost.text}" is not written in the paragraphs` };
  }

  if (visual.template === "sketch") {
    const loose = visual.links.find((l) => l.from === l.to || l.from >= visual.parts.length || l.to >= visual.parts.length);
    if (loose) return { problem: `links: an arrow from ${loose.from} to ${loose.to} does not join two of the parts` };
  }

  const known = new Set([...digits(material), ...writtenOut(material)]);
  const invented = claimedNumbers(visual).filter((n) => !known.has(n));
  if (invented.length) return { problem: `${invented.join(", ")} is not in the script or its facts` };

  if (visual.template === "map") {
    const { routeAllowances } = visual;
    const routes = visual.routes.filter((r) => r.tone === "water" || !landCrossings(r.points, routeAllowances).length);
    const dropped = visual.routes.length - routes.length;
    return { visual: { ...visual, routes, ...(dropped > 0 && { source: "Illustrative map" }) } };
  }
  return { visual };
}
