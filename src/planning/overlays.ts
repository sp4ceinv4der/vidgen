// An animation on top of footage: the model picks a label or a single figure that the narration
// itself supports, and the scene keeps it beside its footage. Nothing is paid for: it uses the
// same writer as scene planning, and the animation is drawn locally.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { addMedia, mediaReference } from "../media/library.ts";
import { findLogo, frameColour } from "../media/logos.ts";
import { findSubject, emptiestCorner, type Corner, type Subject } from "../media/subject.ts";
import { imagePath } from "../render/page.ts";
import { visualSchema, type Overlay } from "../render/templates.ts";
import { chaptersOf } from "../scriptwriting/factcheck.ts";
import type { Fact } from "../scriptwriting/model.ts";
import { SYSTEM } from "../scriptwriting/prompts.ts";
import { callModel } from "../services/llm.ts";
import { changeScene, findScene, type PlanningDeps } from "./engine.ts";
import { clip, figuresMatch } from "./visuals.ts";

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
/** What the owner may choose: a kind and where its label and arrow sit. Both are optional. */
export interface OverlayChoice {
  kind?: OverlayKind;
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
  const serves = (kind: string) => (kind === "stat" ? !!(data.figure && data.caption) : kind === "callout" ? !!data.title : true);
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
    candidate = { template: "stat", figure: clip(data.figure, 14), caption: clip(data.caption, 70), ...(data.kicker && { kicker: clip(data.kicker, 30) }), corner: choice.corner ?? emptiestCorner(subject, "stat", ["top-right", "bottom-left"]), cue };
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
  changeScene(deps, scene.id, { ...scene.data, overlay: { ...overlay, corner } });
}
