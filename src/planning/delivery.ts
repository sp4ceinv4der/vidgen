// How a Grok voice reads the script. The model only places tags: the words stay as approved.
import { z } from "zod";
import { SYSTEM } from "../scriptwriting/prompts.ts";
import { GROK_PREFIX } from "../services/speech.ts";
import { callStep, type LlmDeps } from "../services/llm.ts";
import { stripTags } from "../tts/tags.ts";

export const DELIVERIES = ["calm", "documentary", "dramatic"] as const;
export type Delivery = (typeof DELIVERIES)[number];
export type Voice = { id: string; speed: number; delivery?: Delivery };

/** Delivery applies to Grok voices; the local ones have no such control. */
export function voiceFor(id: string, delivery: Delivery = "documentary"): Voice {
  if (!id.startsWith(GROK_PREFIX)) return { id, speed: 1 };
  return { id, speed: delivery === "documentary" ? 1 : 0.95, delivery };
}

const STYLE = {
  documentary:
    "Measured and confident. Add [pause] before a reveal or a turn, and <emphasis>…</emphasis> on a key fact. Leave most sentences untouched.",
  dramatic:
    "Tense storytelling. Use [pause] and [long-pause] around reveals, <emphasis>…</emphasis> on what is at stake, and <slow>…</slow> or <soft>…</soft> on grave moments. Some sentences stay untouched.",
};

const schema = z.object({ sentences: z.array(z.string()) });

/** One tagged line per sentence, or undefined when the voice takes no tags. */
export async function directDelivery(
  llm: LlmDeps,
  call: { purpose: string; projectId: string; voice: Voice; sentences: string[]; signal?: AbortSignal; approvedAt?: number },
): Promise<string[] | undefined> {
  const { voice, sentences } = call;
  if (!voice.delivery || voice.delivery === "calm") return undefined;
  const answer = await callStep(llm, {
    purpose: call.purpose,
    projectId: call.projectId,
    system: SYSTEM,
    prompt: `Mark up narration for a text to speech voice. Style: ${STYLE[voice.delivery]}
The only tags allowed are [pause], [long-pause], <emphasis></emphasis>, <slow></slow> and <soft></soft>.
Return every sentence, in order, one for one. Change no word and no punctuation: only add tags.
${JSON.stringify(sentences)}`,
    schema,
    maxOutputTokens: 8_000,
    signal: call.signal,
    approvedAt: call.approvedAt,
  });
  // A sentence whose words were changed is read plain.
  return sentences.map((sentence, i) => {
    const tagged = answer.sentences[i]?.trim();
    const words = (text: string) => stripTags(text).replace(/\s/g, "");
    return tagged && tagged.length <= 600 && words(tagged) === words(sentence) ? tagged : sentence;
  });
}
