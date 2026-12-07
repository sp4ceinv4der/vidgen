// Production targets that are choices, not code (docs/DESIGN_SYSTEM.md).
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ROOT_DIR } from "../paths.ts";

const range = z.object({ min: z.number().positive(), max: z.number().positive() });

const schema = z.object({
  sceneSeconds: range,
  wordsPerMinute: range,
  /** Added to every generated clip's prompt, so clips share one look. */
  clipStyle: z.string().trim().min(1),
  /** Background music, relative to the narration's loudness. */
  music: z.object({ levelDb: z.number().min(-40).max(-6) }),
});

export const production = schema.parse(JSON.parse(readFileSync(path.join(ROOT_DIR, "config", "production.json"), "utf8")));
