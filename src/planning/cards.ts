// Rewrites the words on a planned documentary's text cards so they tell its story with the sound
// off. Only the cards change: footage, generated clips, maps and charts stay as they are, so
// nothing paid for is lost the way planning again would lose it.
import { z } from "zod";
import { chaptersOf } from "../scriptwriting/factcheck.ts";
import type { Fact } from "../scriptwriting/model.ts";
import { SYSTEM } from "../scriptwriting/prompts.ts";
import { callModel } from "../services/llm.ts";
import { changeScene, latestPlan, type PlanningDeps } from "./engine.ts";
import { checkVisual, clip, figuresMatch } from "./visuals.ts";

/** What on-screen text must do; scene planning is asked for the same. */
export const CARD_RULES = `Read in order with the sound off, the cards must tell the story by themselves: what the
subject is, what a viewer would assume, where that turns out to be wrong and what follows.
- Write complete, plain claims or questions, not topic labels ("Satellites? Almost none of it.",
  not "Data traffic").
- Where the narration turns, make the turn visible with two or three short lines: the setup
  first, the surprise last. The last line is shown as the point of the card.
- A card follows from the one before it; never repeat a card's wording.
- The kicker (at most 30 characters) says where we are in the story: a place, a year or a step
  such as "The twist". It is not the chapter title.
- "highlight" is one to three words of a line, copied exactly, that carry its meaning.`;

const answerSchema = z.object({
  cards: z.array(
    z.object({
      id: z.number().int(),
      kicker: z.string(),
      lines: z.array(z.object({ text: z.string(), sentence: z.number().int(), highlight: z.string() })),
    }),
  ),
});

export async function rewriteCards(deps: PlanningDeps, projectId: string): Promise<number> {
  const plan = latestPlan(deps, projectId);
  if (!plan) throw new Error("Plan the scenes first");
  if (plan.job.status === "queued" || plan.job.status === "running") {
    throw new Error("Wait until planning has finished before changing scenes");
  }

  // Neighbours showing the very same card are produced as one, so they are rewritten as one.
  type Row = (typeof plan.scenes)[number];
  const groups: Row[][] = [];
  const groupOf = new Map<string, number>();
  let previous: Row | undefined;
  for (const row of plan.scenes) {
    if (row.data.visual.template === "kinetic") {
      const same =
        previous?.data.visual.template === "kinetic" &&
        previous.data.chapter === row.data.chapter &&
        JSON.stringify(previous.data.visual) === JSON.stringify(row.data.visual);
      if (same) groups.at(-1)!.push(row);
      else groups.push([row]);
      groupOf.set(row.key, groups.length - 1);
    }
    previous = row;
  }
  if (!groups.length) throw new Error("These scenes have no text cards");

  const listed = plan.scenes.map((row, i) => {
    const id = groupOf.get(row.key);
    const heading = row.data.chapter === plan.scenes[i - 1]?.data.chapter ? "" : `\n## ${row.data.chapter}\n`;
    const kind = id === undefined ? `(${row.data.source === "animation" ? row.data.visual.template : "footage"})` : `CARD ${id}`;
    const sentences = row.data.sentences.map((s, n) => (id === undefined ? s : `[${n}] ${s}`)).join(" ");
    return `${heading}${kind}: ${sentences}`;
  });

  const { data } = await callModel(deps.llm, {
    purpose: `cards:${plan.id}`,
    projectId,
    system: SYSTEM,
    prompt: `A documentary's scenes in order, with the narration spoken over each. Those marked CARD show
only large type, and you write it. The others show pictures and are listed for context.
${listed.join("\n")}

${CARD_RULES}

Answer with one entry per CARD: its "id", the "kicker", and 1 to 3 "lines" of at most 60
characters, each with the "sentence" number during which it appears and its "highlight" or "".
Say nothing the narration does not, keep numbers in the same digits, and keep its caution: what
is reported, estimated or disputed stays so on screen.`,
    schema: answerSchema,
    maxOutputTokens: 16_000,
  });

  const chapters = chaptersOf(deps, plan.versionId);
  let rewritten = 0;
  for (const card of data.cards) {
    const rows = groups[card.id];
    if (!rows || !card.lines.length) continue;
    const { chapter } = rows[0]!.data;
    const facts = (chapters.find((c) => c.title === chapter)?.facts ?? []) as Fact[];
    const material = [
      chapter,
      ...plan.scenes.filter((s) => s.data.chapter === chapter).flatMap((s) => s.data.sentences),
      ...facts.flatMap((f) => [f.statement, f.quote]),
    ].join("\n");
    const kicker = clip(card.kicker, 40);
    const checked = checkVisual(
      {
        template: "kinetic",
        json: JSON.stringify({
          ...(kicker && (!/\d/.test(kicker) || figuresMatch(kicker, material)) && { kicker }),
          lines: card.lines.slice(0, 3).map((line) => ({
            text: clip(line.text, 80),
            // A card spread over several scenes has no one sentence to wait for.
            ...(rows.length === 1 && { cue: line.sentence }),
            ...(line.highlight && line.text.includes(line.highlight) && { highlight: line.highlight }),
          })),
        }),
      },
      rows[0]!.data.sentences.length,
      material,
    );
    // A card with a figure the script does not state keeps its old words.
    if (!("visual" in checked)) continue;
    for (const row of rows) changeScene(deps, row.id, { ...row.data, visual: checked.visual });
    rewritten++;
  }
  return rewritten;
}
