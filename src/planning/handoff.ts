// One ordered paragraph per scene keeps narration and visuals together through review.
// Only drawn templates, with no filenames, media, provider or production options.
import { z } from "zod";
import { ICONS } from "../render/templates.ts";
import { FACT_KINDS } from "../scriptwriting/model.ts";
import { splitSentences } from "../scriptwriting/sentences.ts";
import type { SceneData } from "./model.ts";
import { checkVisual } from "./visuals.ts";

const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\x00-\x1f\x7f]+$/);
const factId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const visual = z.discriminatedUnion("template", [
  z.strictObject({ template: z.literal("title"), title: text(80), subtitle: text(100).optional() }),
  z.strictObject({
    template: z.literal("kinetic"),
    lines: z.array(z.strictObject({ text: text(80) })).min(1).max(3),
  }),
  z.strictObject({
    template: z.literal("flow"), heading: text(60),
    stops: z.array(z.strictObject({ label: text(26), icon: z.enum(ICONS) })).min(2).max(6),
  }),
  z.strictObject({
    template: z.literal("bars"), heading: text(60), unit: text(30),
    bars: z.array(z.strictObject({ label: text(30), value: z.number().positive().max(1e15), cue: z.int().nonnegative() })).min(2).max(6),
  }),
]);

export const handoffSchema = z.strictObject({
  version: z.literal(1),
  title: text(200), topic: text(500), summary: text(2000),
  facts: z.array(z.strictObject({
    id: factId, kind: z.enum(FACT_KINDS), statement: text(1000), source: text(500), quote: text(1000).optional(),
  })).max(500),
  chapters: z.array(z.strictObject({
    title: text(200),
    scenes: z.array(z.strictObject({
      title: text(80), text: text(900), facts: z.array(factId).max(20),
      transition: z.enum(["fade", "dip", "wipe", "lay"]), visual,
    })).min(1).max(100),
  })).min(1).max(20),
});
export type Handoff = z.infer<typeof handoffSchema>;
export const MAX_HANDOFF_BYTES = 1_000_000;

export function validateHandoff(input: unknown) {
  const handoff = handoffSchema.parse(input);
  if (Buffer.byteLength(JSON.stringify(handoff)) > MAX_HANDOFF_BYTES) throw new Error("Handoff too large");
  const known = new Map(handoff.facts.map((fact) => [fact.id, fact]));
  if (known.size !== handoff.facts.length) throw new Error("Duplicate fact id");
  const used = new Set<string>();
  const scenes = handoff.chapters.map((chapter) => chapter.scenes.map((scene): SceneData => {
    const statements = scene.facts.map((id) => {
      const fact = known.get(id);
      if (!fact) throw new Error(`Unknown fact ${id}`);
      used.add(id);
      return fact.statement;
    });
    const sentences = splitSentences(scene.text);
    const { template, ...params } = scene.visual;
    if (scene.visual.template === "bars" && scene.visual.bars.some((b) => b.cue >= sentences.length)) {
      throw new Error("Bar cue outside the scene narration");
    }
    const checked = checkVisual({ template, json: JSON.stringify(params) }, sentences.length, [scene.text, ...statements].join("\n"));
    if ("problem" in checked) throw new Error(`Invalid visual in ${scene.title}: ${checked.problem}`);
    return {
      title: scene.title, chapter: chapter.title, transition: scene.transition, sentences,
      visual: checked.visual, source: "animation", searched: true, candidates: [],
    };
  }));
  if (used.size !== known.size) throw new Error("Unreferenced fact");
  return { handoff, scenes };
}

export const stagedPlanKey = (versionId: string) => `handoff-plan:${versionId}`;
export const importReceiptKey = (digest: string) => `handoff-import:${digest}`;
