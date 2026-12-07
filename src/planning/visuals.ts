// Turns what the planner proposed into visuals that are safe to render: parameters that fit the
// template, cues that exist, numbers that are in the script, and routes that stay at sea.
import { cuesIn, visualSchema, type Visual } from "../render/templates.ts";
import { landCrossings } from "../render/map.ts";

/** Templates the planner may fill. compare, counter and section draw ships and canals only. */
export const PLANNABLE = ["title", "map", "timeline", "bars", "statement", "kinetic"] as const;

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
    case "kinetic":
      return digits(visual.lines.map((l) => l.text).join(" "));
    case "title":
      return digits([visual.title, visual.subtitle ?? ""].join(" "));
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
  const parsed = visualSchema.safeParse(clampCues({ ...params, template: proposal.template }, sentences - 1));
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    return { problem: `${issue.path.join(".")}: ${issue.message}` };
  }
  const visual = parsed.data;
  if (cuesIn(visual).some((cue) => cue >= sentences)) return { problem: "a cue has no sentence" };

  const known = new Set(digits(material));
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
