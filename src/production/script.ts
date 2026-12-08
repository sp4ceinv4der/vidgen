import { readFileSync } from "node:fs";
import { z } from "zod";
import { cuesIn, visualSchema } from "../render/templates.ts";

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "use lowercase letters, digits and hyphens");
const text = z.string().trim().min(1);

const sceneSchema = z.object({
  id: slug,
  title: text,
  /** Scenes of one chapter share it; used for the video's chapter list. */
  chapter: text.optional(),
  /** Kokoro truncates long input, so each sentence is synthesized on its own. */
  narration: z.array(text.max(300)),
  /** The narration with delivery tags for voices that act on them. */
  spoken: z.array(text.max(600)).optional(),
  /** Silence before narration starts; never shorter than the transition. */
  leadSeconds: z.number().min(0).max(10).optional(),
  visual: visualSchema,
  /** How this scene arrives: fade by default, dip through black for a change of mood, wipe to move on in time. */
  transition: z.enum(["fade", "dip", "wipe"]).default("fade"),
  /** Library metadata; does not affect rendering or reuse. */
  tags: z.array(text).default([]),
});

export const scriptSchema = z
  .object({
    slug,
    title: text,
    topic: text,
    /** For the video's description. */
    summary: text.optional(),
    /** Looped quietly under the narration; from the media library, like all outside material. */
    music: z
      .object({ source: z.string().regex(/^media\/[a-f0-9]{64}\.(?:mp3|wav|m4a)$/), credit: text.optional() })
      .optional(),
    voice: z.object({
      id: text,
      speed: z.number().min(0.5).max(2).default(1),
      delivery: z.enum(["calm", "documentary", "dramatic"]).optional(),
    }),
    sources: z.array(z.object({ title: text, url: z.url(), accessedOn: z.iso.date() })).min(1),
    /** Claims the sources do not fully support, for human review before publishing. */
    unverified: z.array(text).default([]),
    scenes: z.array(sceneSchema).min(1),
  })
  .superRefine((script, context) => {
    const seen = new Set<string>();
    script.scenes.forEach((scene, index) => {
      if (seen.has(scene.id)) context.addIssue({ code: "custom", message: `duplicate scene id ${scene.id}` });
      seen.add(scene.id);
      if (!scene.narration.length && scene.visual.template !== "outro") {
        context.addIssue({ code: "custom", path: ["scenes", index], message: "only the closing card may be silent" });
      }
      const highest = Math.max(-1, ...cuesIn(scene.visual));
      if (highest >= scene.narration.length) {
        context.addIssue({
          code: "custom",
          path: ["scenes", index],
          message: `cue ${highest} has no matching narration sentence`,
        });
      }
    });
  });

export type Script = z.infer<typeof scriptSchema>;
export type Scene = Script["scenes"][number];

export function loadScript(file: string): Script {
  return scriptSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}
