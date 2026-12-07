// Title, thumbnail wording and pinned comment suggestions: one model call, only when asked.
import { z } from "zod";
import type { Script } from "../production/script.ts";
import { SYSTEM } from "../scriptwriting/prompts.ts";
import { callModel, type LlmDeps } from "../services/llm.ts";

export const ideasSchema = z.object({
  titles: z.array(z.string()),
  thumbnails: z.array(z.object({ words: z.string(), picture: z.string() })),
  pinnedComment: z.string(),
});

export type Ideas = z.infer<typeof ideasSchema>;

export async function publishingIdeas(llm: LlmDeps, projectId: string, script: Script): Promise<Ideas> {
  const narration = script.scenes.flatMap((s) => s.narration).join(" ").slice(0, 40_000);
  const result = await callModel(llm, {
    purpose: `publish:${projectId}`,
    projectId,
    system: SYSTEM,
    prompt: `Documentary: ${script.title}
Narration:
${narration}

Suggest for publishing on YouTube:
- titles: 5 titles that raise curiosity while saying clearly what the video is about, none
  promising anything the narration does not deliver, under 70 characters;
- thumbnails: 3 ideas, each with 2 to 5 words of text and one dominant picture, readable small;
- pinnedComment: a short comment inviting a real discussion about the subject.
Use only what the narration says.`,
    schema: ideasSchema,
    maxOutputTokens: 6_000,
  });
  return result.data;
}
