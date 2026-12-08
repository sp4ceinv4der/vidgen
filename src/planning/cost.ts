// What a documentary has cost so far, and what producing it will still add. Rendering is local
// and free; money goes on generated clips, paid narration and paid model calls.
import { existsSync } from "node:fs";
import { eq } from "drizzle-orm";
import { aiCalls, generations } from "../db/schema.ts";
import { toAbsolute } from "../paths.ts";
import { characterCost } from "../pricing/pricing.ts";
import { GROK_PREFIX, SPEECH_MODEL, speechKey } from "../services/speech.ts";
import type { DocumentaryCost } from "../server/contract.ts";
import { latestPlan, type PlanningDeps } from "./engine.ts";

export function documentaryCost(deps: PlanningDeps, projectId: string): DocumentaryCost {
  const { db, prices } = deps.llm;
  const plan = latestPlan(deps, projectId);
  const voice = plan?.voice as { id: string; speed: number } | undefined;

  // The paid lines of the current scenes, by the name each is kept and recorded under.
  const lines = new Map<string, string>();
  if (voice?.id.startsWith(GROK_PREFIX)) {
    for (const { data } of plan!.scenes) {
      data.sentences.forEach((sentence, i) => {
        const text = data.spoken?.[i] ?? sentence;
        lines.set(speechKey(text, voice.id.slice(GROK_PREFIX.length), voice.speed), text);
      });
    }
  }

  // Money held for a call that may have been billed counts as spent.
  const spent = (row: { actualMicros: number | null; reservedMicros: number }) => row.actualMicros ?? row.reservedMicros;
  const clips = db
    .select()
    .from(generations)
    .where(eq(generations.projectId, projectId))
    .all()
    .filter((g) => !g.simulated)
    .reduce((sum, g) => sum + spent(g), 0);
  let narration = 0;
  let writing = 0;
  for (const call of db.select().from(aiCalls).all()) {
    const speech = call.purpose.startsWith("speech:");
    // Narration paid for before it was recorded by documentary is found by its lines.
    const ours = call.projectId === projectId || (speech && !call.projectId && lines.has(call.purpose.slice("speech:".length)));
    if (!ours) continue;
    if (speech) narration += spent(call);
    else writing += spent(call);
  }

  const toCome = [...lines]
    .filter(([key]) => !existsSync(toAbsolute(deps.production.dataDir, `cache/speech/${key}.pcm`)))
    .reduce((sum, [, text]) => sum + (characterCost(prices, "xai", SPEECH_MODEL, text.length) ?? 0), 0);

  return {
    clipsMicros: clips,
    narrationMicros: narration,
    writingMicros: writing,
    spentMicros: clips + narration + writing,
    toComeMicros: toCome,
  };
}
