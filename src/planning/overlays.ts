// An animation on top of footage: the model picks a label or a single figure that the narration
// itself supports, and the scene keeps it beside its footage. Nothing is paid for: it uses the
// same writer as scene planning, and the animation is drawn locally.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { addMedia, listMedia, mediaReference } from "../media/library.ts";
import { findLogo, frameColour } from "../media/logos.ts";
import { findSubject, emptiestCorner, type Corner, type Subject } from "../media/subject.ts";
import { imagePath } from "../render/page.ts";
import { overlaySchema, TEMPLATES, visualSchema, type Overlay } from "../render/templates.ts";
import { chaptersOf } from "../scriptwriting/factcheck.ts";
import type { Fact } from "../scriptwriting/model.ts";
import { SYSTEM } from "../scriptwriting/prompts.ts";
import { callModel } from "../services/llm.ts";
import { changeScene, findScene, latestPlan, type PlanningDeps } from "./engine.ts";
import { checkVisual, clip, figuresMatch, PLANNABLE } from "./visuals.ts";

const answerSchema = z.object({
  kicker: z.string(),
  title: z.string(),
  sub: z.string(),
  figure: z.string(),
  caption: z.string(),
  sentence: z.number().int(),
  company: z.string(),
});

export const OVERLAY_KINDS = ["trace", "highlight", "ring", "arrow", "pulse", "callout", "stat", "logo"] as const;
export type OverlayKind = (typeof OVERLAY_KINDS)[number];

/** Animations that can be laid over footage as a card: every one the planner can fill, and the clipping. Those that need a found picture are left out. */
export const INSET_TEMPLATES = [...PLANNABLE.filter((id) => !["portrait", "brand", "place"].includes(id)), "clipping"] as const;
export const isInset = (kind: string): kind is `template:${(typeof INSET_TEMPLATES)[number]}` =>
  kind.startsWith("template:") && (INSET_TEMPLATES as readonly string[]).includes(kind.slice(9));
/** What the owner may choose: a kind and where its label and arrow sit. Both are optional. */
export interface OverlayChoice {
  kind?: OverlayKind | `template:${string}`;
  /** For a card: seconds into the scene at which it arrives (the footage plays alone until then). */
  start?: number;
  corner?: Corner;
  /** A picture of the owner's own (base64) to show on a framed card, with an optional name under it. */
  picture?: { data: string; name?: string };
}

export async function addOverlay(deps: PlanningDeps, projectId: string, key: string, choice: OverlayChoice = {}): Promise<Overlay> {
  const { plan, scene } = findScene(deps, projectId, key);
  if (scene.data.visual.template !== "clip") throw new Error("This scene has no footage. Choose footage first.");
  const sentences = scene.data.sentences;
  const visual = scene.data.visual;

  // Where the subject of the footage is, so the animation keeps off it. Without the local model
  // (or if it fails) the label goes where it always did.
  let subject: Subject | undefined;
  if (deps.segmenter) {
    try {
      subject = await findSubject(deps.segmenter, imagePath(visual.source, deps.production.dataDir), visual.start, scene.data.seconds ?? 8, visual.focus);
    } catch (error) {
      deps.production.log?.(`Could not find the subject of ${key}: ${error instanceof Error ? error.message : String(error)}`);
      subject = undefined;
    }
  }

  // Any other animation: the model writes its parameters from this scene's narration, and it is laid over the footage as a card.
  if (choice.kind && choice.kind.startsWith("template:")) {
    const auto = choice.kind === "template:auto";
    if (!auto && !isInset(choice.kind)) throw new Error("That animation cannot be laid over footage.");
    const total = sentences.reduce((sum, s) => sum + s.length, 0) || 1;
    const sceneSeconds = scene.data.seconds ?? 8;
    const start = choice.start ?? 0;
    // Where the sentences fall in the scene, by length, so the card's cues land after it arrives.
    let spent = 0;
    const first = Math.max(0, sentences.findIndex((s) => { const at = (spent / total) * sceneSeconds; spent += s.length; return at >= start - 0.5; }));
    const when = start > 0 ? `\n\nThe footage plays alone for the first ${start.toFixed(0)} seconds and the card arrives then, as sentence [${first}] begins: every cue must be ${first} or higher.` : "";
    let id = auto ? undefined : (choice.kind.slice(9) as keyof typeof TEMPLATES);
    if (!id) {
      const { data: pick } = await callModel(deps.llm, {
        purpose: `overlay-pick:${plan.id}:${key}`,
        projectId,
        system: SYSTEM,
        prompt: `A documentary scene shows footage, and this narration is spoken over it:
${sentences.map((s, n) => `[${n}] ${s}`).join("\n")}

Choose the one animation that best shows what the narration from sentence [${first}] on says, to be laid over the footage as a card. Prefer one that shows something the viewer could not see in the footage: a quoted document, a figure, a timeline, a comparison, a diagram, a map.
${INSET_TEMPLATES.map((t) => `- ${t}: ${TEMPLATES[t as keyof typeof TEMPLATES].description.slice(0, 140)}`).join("\n")}
Answer with the name only.`,
        schema: z.object({ template: z.enum(INSET_TEMPLATES) }),
        maxOutputTokens: 300,
      });
      id = pick.template as keyof typeof TEMPLATES;
    }
    const chapters = chaptersOf(deps, plan.versionId);
    const facts = (chapters.find((c) => c.title === scene.data.chapter)?.facts ?? []) as Fact[];
    const material = [scene.data.chapter, ...sentences, ...facts.flatMap((f) => [f.statement, f.quote])].join("\n");
    const { description, params } = TEMPLATES[id];
    const { data } = await callModel(deps.llm, {
      purpose: `overlay-card:${plan.id}:${key}:${id}`,
      projectId,
      system: SYSTEM,
      prompt: `A documentary scene shows footage while this narration is spoken. Fill in the animation "${id}" (${description}) to be laid over the footage as a card.

Narration, by sentence:
${sentences.map((s, n) => `[${n}] ${s}`).join("\n")}

Facts of this chapter:
${facts.map((f) => `- ${f.statement}`).join("\n") || "(none)"}

The animation's parameters are a JSON object matching this JSON Schema:
${JSON.stringify(z.toJSONSchema(params as z.ZodType))}

${when}

Rules: say nothing the narration and facts do not say; keep numbers in the same digits and keep their caution. A "cue" is the number of a sentence in this scene, counted from 0. Leave out any picture, image or press parameters. Keep on-screen text short. Answer with the parameters as a JSON string.`,
      schema: z.object({ parameters: z.string() }),
      maxOutputTokens: 4_000,
    });
    const checked = checkVisual({ template: id, json: data.parameters }, sentences.length, material);
    if ("problem" in checked) throw new Error(`The animation could not be written: ${checked.problem}. Try again.`);
    const overlay = overlaySchema.parse({ template: "inset", visual: checked.visual, scale: 0.62, ...(start > 0 && { start }) });
    changeScene(deps, scene.id, { ...scene.data, overlay });
    return overlay;
  }

  // The owner's own picture needs no writing: it goes on a framed card as it is.
  if (choice.picture) {
    const bytes = Buffer.from(choice.picture.data, "base64");
    if (bytes.length === 0 || bytes.length > 12 * 1024 * 1024) throw new Error("The picture must be under 12 MB.");
    const folder = await mkdtemp(path.join(os.tmpdir(), "documentary-upload-"));
    try {
      const file = path.join(folder, "picture.png");
      // Any common format becomes a PNG of a sensible size, which is what the library and the card take.
      await sharp(bytes).rotate().resize(1600, 1600, { fit: "inside", withoutEnlargement: true }).png().toFile(file);
      const stored = await addMedia({ db: deps.llm.db, dataDir: deps.production.dataDir }, file, {
        origin: "own", licence: "own", credit: "Own picture", description: choice.picture.name?.trim() || "Picture uploaded by the owner",
      });
      const name = choice.picture.name?.trim().slice(0, 40);
      const overlay = visualSchema.parse({
        template: "logo",
        picture: { file: mediaReference(stored), credit: stored.credit },
        ...(name && { name }),
        frame: await frameColour(deps.production.dataDir, stored.relativePath),
        corner: choice.corner ?? emptiestCorner(subject, "logo", ["top-right", "top-left", "bottom-left"]),
        cue: 0,
      }) as Overlay;
      changeScene(deps, scene.id, { ...scene.data, overlay });
      return overlay;
    } catch (error) {
      throw error instanceof Error && /Input buffer|unsupported image|corrupt/i.test(error.message) ? new Error("This file could not be read as a picture.") : error;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  // Every press moves on to the next kind, so "Another animation" never repeats the one already
  // there. Kinds that point at an object need footage that is one object standing still.
  const OBJECT_KINDS = ["trace", "highlight", "ring", "arrow", "pulse"] as const;
  const order: string[] = subject?.single ? [...OBJECT_KINDS, "callout", "stat"] : ["callout", "stat"];
  const current = scene.data.overlay ? (scene.data.overlay.template === "mark" ? scene.data.overlay.style : scene.data.overlay.template) : undefined;
  const shows = visual.label || scene.data.candidates?.find((c) => c.fileUrl && visual.source && c.title)?.title || "";

  const chapters = chaptersOf(deps, plan.versionId);
  const facts = (chapters.find((c) => c.title === scene.data.chapter)?.facts ?? []) as Fact[];
  const material = [scene.data.chapter, ...sentences, ...facts.flatMap((f) => [f.statement, f.quote])].join("\n");

  // What the neighbouring scenes already show, so the animations differ.
  const index = plan.scenes.findIndex((s) => s.key === key);
  const nearby = plan.scenes
    .slice(Math.max(0, index - 4), index + 5)
    .filter((s) => s.key !== key && s.data.overlay)
    .map((s) => s.data.overlay!.template);

  const { data } = await callModel(deps.llm, {
    purpose: `overlay:${plan.id}:${key}`,
    projectId,
    system: SYSTEM,
    prompt: `A documentary scene shows footage while this narration is spoken. Choose one animation to
draw on top of the footage.

Narration, by sentence:
${sentences.map((s, n) => `[${n}] ${s}`).join("\n")}

Facts of this chapter:
${facts.map((f) => `- ${f.statement}`).join("\n") || "(none)"}

${shows ? `The footage is described as: ${shows.slice(0, 300)}\n\n` : ""}Write the words for it. The kind of animation is chosen by the system; fill every field the
narration supports:
- "title": at most 52 characters, in words from the narration or the footage description. Name
  the thing the footage shows (such as "Thermometer") or the place, person, organisation, year or
  term the narration introduces.
- "company": the one company or organisation the narration names here, as written there (such as
  "Google"); empty when it names none or several.
- "kicker": at most 30 characters, says where we are. "sub": at most 70 characters, a short line.
- "figure" and "caption": only when the narration states a figure. "figure" is at most 14
  characters, written as spoken, such as "176 TWh"; "caption" (at most 70) says what it measures
  and when. Otherwise both are empty.

Rules: say nothing the narration and facts do not say. Keep numbers in the same digits. Keep its
caution: what is reported, estimated or disputed stays so. "sentence" is the sentence number during
which the animation appears.
${nearby.length ? `Nearby scenes already have: ${nearby.join("; ")}. Choose a different kind.` : ""}

Unused text fields are empty strings.`,
    schema: answerSchema,
    maxOutputTokens: 2_000,
  });

  // The first kind in the rotation that these words can serve.
  // Cutting "More than sixty" to "More than…" removes the actual figure.
  const figure = data.figure.trim().replace(/\s+/g, " ");
  const complete = figure.length <= 14 && !/(?:…|\.\.\.)$/.test(figure);
  if (choice.kind === "stat" && !complete) throw new Error("The full figure must fit in 14 characters. Choose a label or shorten the wording.");
  const serves = (kind: string) => (kind === "stat" ? !!(complete && figure && data.caption) : kind === "callout" ? !!data.title : true);
  const from = order.indexOf(current ?? "");
  const chosen = choice.kind;
  const kind = chosen ?? order.map((_, i) => order[(from + 1 + i) % order.length]!).find((k) => k !== current && serves(k));
  if (chosen && (OBJECT_KINDS as readonly string[]).includes(chosen) && !(subject && subject.outline.length >= 8)) {
    throw new Error(
      deps.segmenter
        ? "No object could be found in this footage to draw on. Choose a label or figure instead."
        : "Finding objects in footage needs the local model, which is not available here.",
    );
  }
  if (chosen && !serves(chosen)) throw new Error(chosen === "stat" ? "The narration of this scene states no figure for a figure card." : "The narration of this scene gives nothing to write on a label.");
  if (chosen === "logo" && !data.company.trim()) throw new Error("The narration of this scene names no company to show a logo for.");
  if (!kind) throw new Error("Nothing in this scene's narration calls for an animation.");
  const sound = (text: string) => !/\d/.test(text) || figuresMatch(text, material);
  const cue = Math.min(Math.max(0, data.sentence), sentences.length - 1);
  const words = {
    ...(data.title && { title: clip(data.title, 52) }),
    ...(data.title && data.kicker && { kicker: clip(data.kicker, 30) }),
    ...(data.title && data.sub && { sub: clip(data.sub, 70) }),
  };
  let candidate: Record<string, unknown>;
  if (kind === "logo") {
    const company = clip(data.company.trim(), 40);
    const found = await findLogo({ db: deps.llm.db, dataDir: deps.production.dataDir, fetcher: deps.fetcher }, deps.stock, company);
    if (!found) {
      throw new Error(`No logo of ${company} with a usable licence was found. Add one with: npm run cli -- media add <file> --origin own --licence own --credit "..."`);
    }
    candidate = {
      template: "logo",
      picture: { file: found.relativePath.replace(/^library\//, ""), credit: found.credit },
      name: company,
      ...(data.kicker && { kicker: clip(data.kicker, 30) }),
      frame: await frameColour(deps.production.dataDir, found.relativePath),
      corner: choice.corner ?? emptiestCorner(subject, "logo", ["top-right", "top-left", "bottom-left"]),
      cue,
    };
  } else if (kind === "callout") {
    candidate = { template: "callout", ...words, corner: choice.corner ?? emptiestCorner(subject, "callout", ["bottom-left", "top-right"]), cue };
  } else if (kind === "stat") {
    candidate = { template: "stat", figure, caption: clip(data.caption, 70), ...(data.kicker && { kicker: clip(data.kicker, 30) }), corner: choice.corner ?? emptiestCorner(subject, "stat", ["top-right", "bottom-left"]), cue };
  } else {
    const xs = subject!.outline.map((p) => p[0]), ys = subject!.outline.map((p) => p[1]);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const corner = choice.corner ?? emptiestCorner(subject, "trace", ["bottom-left", "top-right"]);
    candidate =
      kind === "trace"
        ? { template: "trace", outline: subject!.outline, ...words, corner, cue }
        : { template: "mark", style: kind, outline: subject!.outline, box, ...words, corner, cue };
  }
  const texts = Object.entries(candidate).filter((e): e is [string, string] => typeof e[1] === "string" && e[0] !== "template" && e[0] !== "corner").map((e) => e[1]);
  if (!texts.every(sound)) throw new Error("The suggested animation showed a figure the script does not state. Try again.");
  // Both overlays are members of the visual union, and a clip accepts only these.
  const overlay = visualSchema.parse(candidate) as Overlay;
  changeScene(deps, scene.id, { ...scene.data, overlay });
  return overlay;
}

/** What a scene puts on screen, in a few words, so the model can see what surrounds a footage scene. */
function gist(scene: { data: { visual: Record<string, unknown> & { template: string }; footage?: { shows: string }; ai?: { prompt: string } } }): string {
  const visual = scene.data.visual;
  if (visual.template === "clip") {
    const shows = (visual.label as string | undefined) || scene.data.footage?.shows || scene.data.ai?.prompt || "";
    return `footage: ${shows.slice(0, 160)}`;
  }
  const words = ["kicker", "heading", "title", "headline", "caption", "subtitle"]
    .map((k) => visual[k])
    .filter((v): v is string => typeof v === "string" && v.length > 0);
  return `${visual.template} animation${words.length ? `: ${words.join(" / ").slice(0, 160)}` : ""}`;
}

const pickSchema = z.object({
  picks: z.array(z.object({ key: z.string(), kind: z.enum(["label", "figure", "point", "logo"]), reason: z.string() })),
});

/** At most one footage scene in this many is given an animation, so footage still breathes. */
const AT_MOST_ONE_IN = 3;

/**
 * Animations drawn over footage, only where they add something: the model reads every footage
 * scene in context and picks the few where a label, a figure, a mark on the subject or a logo
 * helps the viewer; each pick is then made as if the owner had pressed the button. Scenes that
 * already have an animation are left as they are. Nothing is paid for (the planning writer, and
 * local drawing).
 */
/**
 * A scene whose footage is shorter than the narration: the footage plays, and a card the model
 * picks and writes from the narration arrives when it runs out, so the gap is filled by an
 * animation instead of a frozen frame.
 */
export async function fillGap(deps: PlanningDeps, projectId: string, key: string): Promise<boolean> {
  const { scene } = findScene(deps, projectId, key);
  const visual = scene.data.visual;
  if (visual.template !== "clip" || !visual.fill) return false;
  const item = listMedia(deps.llm.db).find((m) => mediaReference(m) === visual.source);
  const seconds = scene.data.seconds ?? 0;
  // The footage may be slowed to 0.8x (see render/clip.ts).
  const covered = Math.max(0, (Number(item?.durationSeconds ?? 0) - visual.start) * 1.25);
  const start = Math.min(Math.max(1, covered), Math.max(1, seconds - 2));
  await addOverlay(deps, projectId, key, { kind: "template:auto", start });
  return true;
}

export async function suggestOverlays(
  deps: PlanningDeps,
  projectId: string,
  log: (message: string) => void = () => {},
): Promise<{ key: string; kind: string; reason: string }[]> {
  const plan = latestPlan(deps, projectId);
  if (!plan) throw new Error("Plan the scenes first");
  if (plan.job.status === "queued" || plan.job.status === "running") throw new Error("Wait until planning has finished");
  const scenes = plan.scenes;
  const footage = scenes.filter((s) => s.data.visual.template === "clip" && s.data.visual.source);
  const open = footage.filter((s) => !s.data.overlay);
  const already = footage.length - open.length;
  const room = Math.max(0, Math.floor(footage.length / AT_MOST_ONE_IN) - already);
  if (!open.length || room === 0) return [];

  const listing = open.map((s) => {
    const i = scenes.indexOf(s);
    const before = scenes[i - 1] ? gist(scenes[i - 1]!) : "(start)";
    const after = scenes[i + 1] ? gist(scenes[i + 1]!) : "(end)";
    return `[${s.key}] ${gist(s)}
  narration: ${s.data.sentences.join(" ")}
  before: ${before}
  after: ${after}`;
  });

  const { data } = await callModel(deps.llm, {
    purpose: `overlay-picks:${plan.id}`,
    projectId,
    system: SYSTEM,
    prompt: `A documentary shows footage (stock or generated clips) in these scenes. A small animation can
be drawn on top of footage: a "label" naming the place, person, organisation, year or term the
narration introduces; a "figure" card with a number the narration states; a "point" mark (ring,
arrow, outline) on the one object the footage shows, when the narration is about that object; or
the "logo" of the one company the narration names.

Footage scenes, each with its narration and what the scenes just before and after show:
${listing.join("\n\n")}

Pick at most ${room} scenes where an animation really helps the viewer: it names or measures
something the footage alone cannot say, at the moment the narration says it. Do not pick a scene
when:
- the footage is a mood or atmosphere shot whose point is to let the picture breathe;
- the scene before or after already shows the same name or figure as an animation;
- the narration is a joke, a question or a transition with nothing to name or measure;
- the footage does not show what the label or mark would be about ("point" needs footage of
  one object, such as a router, a cable or a plane, that the narration talks about);
- it is right next to another pick (leave at least one footage scene between picks).
Prefer variety of kinds. It is fine to pick fewer, or none. "reason" says in one sentence what
the animation adds.`,
    schema: pickSchema,
    maxOutputTokens: 3_000,
  });

  const known = new Map(open.map((s) => [s.key, s]));
  const picks = data.picks.filter((p, i, all) => known.has(p.key) && all.findIndex((q) => q.key === p.key) === i).slice(0, room);
  const POINTS = ["ring", "arrow", "trace", "highlight", "pulse"] as const;
  let nextPoint = 0;
  const made: { key: string; kind: string; reason: string }[] = [];
  for (const pick of picks) {
    const first: OverlayKind = pick.kind === "label" ? "callout" : pick.kind === "figure" ? "stat" : pick.kind === "logo" ? "logo" : POINTS[nextPoint++ % POINTS.length]!;
    // A mark needs an object found in the footage and a logo needs a licensed picture; a label is the fallback.
    for (const kind of first === "callout" ? [first] : [first, "callout" as const]) {
      try {
        const overlay = await addOverlay(deps, projectId, pick.key, { kind });
        const shown = overlay.template === "mark" ? overlay.style : overlay.template;
        made.push({ key: pick.key, kind: shown, reason: pick.reason });
        log(`${pick.key}: ${shown} (${pick.reason})`);
        break;
      } catch (error) {
        log(`${pick.key}: no ${kind} (${error instanceof Error ? error.message : String(error)})`);
      }
    }
  }
  return made;
}

export function removeOverlay(deps: PlanningDeps, projectId: string, key: string): void {
  const { scene } = findScene(deps, projectId, key);
  const { overlay: _removed, ...rest } = scene.data;
  changeScene(deps, scene.id, rest);
}

/** Moves the label (and the arrow that starts at it) of the animation already on a scene. */
export function moveOverlay(deps: PlanningDeps, projectId: string, key: string, corner: Corner): void {
  const { scene } = findScene(deps, projectId, key);
  const overlay = scene.data.overlay;
  if (!overlay) throw new Error("This scene has no animation to move.");
  if (overlay.template === "inset") throw new Error("A card laid over the footage stays in the middle.");
  changeScene(deps, scene.id, { ...scene.data, overlay: { ...overlay, corner } });
}
