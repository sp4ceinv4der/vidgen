// The shots already asked of the video model, so that new prompts do not repeat them.
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { generations } from "../db/schema.ts";
import { production } from "../production/config.ts";

/** Enough to steer away from, without filling the prompt. */
const MOST = 40;

/** The shot a sent prompt asked for, without the style added to every one. */
export function shotOf(prompt: string): string {
  // The second is how the style used to begin; clips made with it are still compared.
  const ends = [production.clipStyle, "Cinematic editorial documentary footage:"]
    .map((style) => prompt.indexOf(style.slice(0, 40)))
    .filter((at) => at >= 0);
  return prompt.slice(0, Math.min(prompt.length, ...ends)).trim();
}

const sameWords = (shot: string) => shot.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const sameShot = (a: string, b: string) => sameWords(shotOf(a)) === sameWords(shotOf(b));

/** The shots generated for this documentary, and any still only suggested, newest last. */
export function takenShots(db: Db, projectId: string, suggested: string[] = []): string[] {
  const sent = db
    .select()
    .from(generations)
    .where(eq(generations.projectId, projectId))
    .all()
    .map((g) => (g.request as { prompt: string }).prompt);
  const shots = new Map([...sent, ...suggested].map((p) => [sameWords(shotOf(p)), shotOf(p)]));
  shots.delete("");
  return [...shots.values()].slice(-MOST);
}
