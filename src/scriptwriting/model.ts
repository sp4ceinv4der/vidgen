// What a script run is given and what the models must answer with.
import { z } from "zod";

export const WORDS_PER_MINUTE = 150;

export const paramsSchema = z.object({
  topic: z.string().trim().min(3, "Describe the topic in a few words").max(500),
  minutes: z.number().int().min(2).max(40).default(25),
  /** Not used in writing: kept with the request for narration. */
  voice: z.string().min(1).optional(),
  delivery: z.enum(["calm", "documentary", "dramatic"]).optional(),
  audience: z.string().trim().max(200).default("curious general viewers"),
  language: z.string().trim().min(2).max(40).default("English"),
  style: z.string().trim().max(200).default("Vox-style explanatory documentary"),
  tone: z.string().trim().max(200).default("engaging, informative and accessible"),
  detail: z.enum(["overview", "balanced", "deep"]).default("balanced"),
  chapters: z.number().int().min(3).max(12).default(7),
  instructions: z.string().trim().max(6000).default(""),
});

export type ScriptParams = z.infer<typeof paramsSchema>;

export const FACT_KINDS = ["fact", "estimate", "interpretation", "disputed", "hypothesis", "speculation"] as const;

export const planSchema = z.object({ queries: z.array(z.string()) });

export const outlineSchema = z.object({
  title: z.string(),
  summary: z.string(),
  chapters: z.array(
    z.object({
      title: z.string(),
      purpose: z.string(),
      facts: z.array(
        z.object({ statement: z.string(), kind: z.enum(FACT_KINDS), source: z.string(), quote: z.string() }),
      ),
    }),
  ),
});

export const chapterSchema = z.object({
  paragraphs: z.array(z.object({ text: z.string(), facts: z.array(z.string()) })),
  productionNotes: z.string(),
});

export interface Fact {
  id: string;
  statement: string;
  kind: (typeof FACT_KINDS)[number];
  source: string;
  quote: string;
}

export interface Outline {
  title: string;
  summary: string;
  chapters: { title: string; purpose: string; facts: Fact[] }[];
}

export interface Chapter {
  title: string;
  paragraphs: { text: string; facts: string[] }[];
  facts: Fact[];
  notes: string;
}

export const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;
