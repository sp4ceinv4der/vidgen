// Title and thumbnail combinations for YouTube's Test & Compare: each one a title and the
// wording and picture of a thumbnail that add to each other instead of repeating. One model
// call, only when asked.
import { z } from "zod";
import type { Script } from "../production/script.ts";
import { SYSTEM } from "../scriptwriting/prompts.ts";
import { callModel, type LlmDeps } from "../services/llm.ts";
import { figuresMatch } from "./visuals.ts";

export const PACKAGES = 3;

/** What makes a thumbnail picture work, for the model that writes the image prompt. */
const SUBJECT_RULES = `a prompt for an image model, in English, 40 to 70 words, in this order: the single subject
  in concrete physical detail (what it is, its material, its state: never an abstract idea); one decisive
  moment or detail that tells the story, so the picture alone raises a question; the camera (for example
  "extreme close-up, 85mm, shallow depth of field" or "low angle wide shot"); the light (one clear source,
  such as "cold blue rim light from the left" or "warm light from a single break in the clouds"); a
  two-colour palette with strong contrast (for example deep teal against amber); and the composition: the
  subject on the right half, the left third dark and uncluttered so a headline can sit on it. It must be a
  photograph-like cinematic still of something that can really be photographed, with one focal point and
  not a collage. No text, letters, numbers, logos or real, recognisable people. Never describe a map, a
  diagram or a screen.`;

export const packageSchema = z.object({
  title: z.string(),
  /** 2 to 5 words on the thumbnail. */
  words: z.string(),
  /** A figure the narration states, or "". */
  number: z.string().default(""),
  /** What the thumbnail picture shows, written as a prompt for an image model. */
  subject: z.string(),
  /** Why this pair should make someone click, for the owner. */
  angle: z.string().default(""),
});

export const packagesSchema = z.object({ packages: z.array(packageSchema) });

export type Package = z.infer<typeof packageSchema>;

const wordCount = (words: string) => words.trim().split(/\s+/).filter(Boolean).length;

export function cleanedPackages(packages: Package[], narration: string): Package[] {
  return packages
    .map((p) => ({
      ...p,
      title: p.title.trim().slice(0, 100),
      words: p.words.trim(),
      number: figuresMatch(p.number, narration) && p.number.trim().length <= 8 ? p.number.trim() : "",
    }))
    .filter((p) => p.title && wordCount(p.words) >= 2 && wordCount(p.words) <= 5 && p.words.length <= 40 && p.subject.trim())
    .slice(0, PACKAGES);
}

export async function writePackages(llm: LlmDeps, projectId: string, script: Script, previous: Package[] = []): Promise<Package[]> {
  const narration = script.scenes.flatMap((s) => s.narration).join(" ").slice(0, 40_000);
  const result = await callModel(llm, {
    purpose: `packages:${projectId}`,
    projectId,
    system: SYSTEM,
    prompt: `Documentary: ${script.title}
Narration:
${narration}

Write ${PACKAGES} different title and thumbnail combinations for this video, to be tried against each
other in YouTube's Test & Compare, in the language of the narration. Each takes a different angle
(for example: the surprising fact, the stakes, the mystery). For each:
- title: under 70 characters, raises curiosity while saying clearly what the video is about,
  promises nothing the narration does not deliver;
- words: 2 to 5 words for the thumbnail that add something the title does not say, never repeating it;
- number: a short striking figure the narration states, written as on screen (such as "99%"), or "";
- subject: ${SUBJECT_RULES}
- angle: one sentence on why this pair makes a viewer click.
Use only what the narration says.
The video's own working title is "${script.title}": it is not one of the options, so write new titles, none
of which repeats it.${previous.length ? `
These were written before and the owner wants different ones, so do not repeat or lightly reword any:
${previous.map((p) => `- ${p.title} / ${p.words}`).join("\n")}` : ""}`,
    schema: packagesSchema,
    maxOutputTokens: 4_000,
  });
  const packages = cleanedPackages(result.data.packages, narration);
  if (!packages.length) throw new Error("The model's combinations were unusable. Try again.");
  return packages;
}

export const PARTS = ["title", "words", "subject", "all"] as const;
export type Part = (typeof PARTS)[number];

/** Rewrites one combination as the owner asks, changing only the part they chose. One model call. */
export async function revisePackage(
  llm: LlmDeps,
  projectId: string,
  script: Script,
  current: Package,
  instruction: string,
  part: Part,
): Promise<Package> {
  const narration = script.scenes.flatMap((s) => s.narration).join(" ").slice(0, 40_000);
  const changing = {
    title: "only the title",
    words: "only the thumbnail words",
    subject: "only the picture subject (the image prompt)",
    all: "the title, thumbnail words and picture subject",
  }[part];
  const result = await callModel(llm, {
    purpose: `package-revise:${projectId}`,
    projectId,
    system: SYSTEM,
    prompt: `Documentary: ${script.title}
Narration:
${narration}

A YouTube title and thumbnail combination:
${JSON.stringify({ title: current.title, words: current.words, number: current.number, subject: current.subject })}

The owner asks: ${instruction.trim()}

Rewrite ${changing} so that it clearly differs from the current one and follows the request. Return the whole combination, leaving every other part exactly as it is.
Rules as before: title under 70 characters that raises curiosity and says clearly what the video is
about, promising nothing the narration does not deliver; words are 2 to 5 words that add to the title
without repeating it; subject is ${SUBJECT_RULES} number is a figure the narration states, or "". Use only what the narration says.
Write the angle as one sentence on why this pair makes a viewer click.`,
    schema: packageSchema,
    maxOutputTokens: 1_500,
  });
  const changed = result.data;
  const merged: Package = {
    ...current,
    angle: changed.angle || current.angle,
    ...(part === "title" || part === "all" ? { title: changed.title } : {}),
    ...(part === "words" || part === "all" ? { words: changed.words, number: changed.number } : {}),
    ...(part === "subject" || part === "all" ? { subject: changed.subject } : {}),
  };
  const [clean] = cleanedPackages([merged], narration);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const kept =
    (part === "title" && clean && same(clean.title, current.title)) ||
    (part === "words" && clean && same(clean.words, current.words)) ||
    (part === "subject" && clean && same(clean.subject, current.subject));
  if (kept) throw new Error("Claude kept it as it was. Say more specifically what to change, for example the angle or the wording.");
  if (!clean) throw new Error("The rewrite was unusable (thumbnail words must be 2 to 5 words). Try again.");
  return clean;
}
