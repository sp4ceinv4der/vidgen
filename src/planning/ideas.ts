// What goes with the video on YouTube: titles, the opening of the description, hashtags, tags,
// thumbnail wording and a pinned comment. One model call, only when asked.
import { z } from "zod";
import type { Script } from "../production/script.ts";
import { SYSTEM } from "../scriptwriting/prompts.ts";
import { callModel, type LlmDeps } from "../services/llm.ts";
import { figuresMatch } from "./visuals.ts";

const thumbnailIdea = z.object({ words: z.string(), picture: z.string(), number: z.string() });

const answerSchema = z.object({
  titles: z.array(z.string()),
  hook: z.string(),
  hashtags: z.array(z.string()),
  tags: z.array(z.string()),
  thumbnails: z.array(thumbnailIdea),
  pinnedComment: z.string(),
});

/** As saved; ideas saved earlier have fewer parts. */
export const ideasSchema = answerSchema.extend({
  hook: z.string().default(""),
  hashtags: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  thumbnails: z.array(thumbnailIdea.extend({ number: z.string().default("") })),
});

export type Ideas = z.infer<typeof ideasSchema>;

/** YouTube's limit for all tags together. */
const TAG_CHARACTERS = 500;

function cleaned(ideas: Ideas, narration: string): Ideas {
  const hashtags = ideas.hashtags.map((h) => h.replace(/[^\p{L}\p{N}_]/gu, "")).filter(Boolean);
  let length = 0;
  const tags = [...new Set(ideas.tags.map((tag) => tag.replace(/[#,<>]/g, " ").replace(/\s+/g, " ").trim()))].filter(
    (tag) => tag && (length += tag.length + 1) <= TAG_CHARACTERS,
  );
  return {
    ...ideas,
    hashtags: [...new Set(hashtags)].slice(0, 5).map((h) => `#${h}`),
    tags,
    // A figure the video never states does not go on its thumbnail.
    thumbnails: ideas.thumbnails.map((t) => ({ ...t, number: figuresMatch(t.number, narration) ? t.number.trim() : "" })),
  };
}

export async function publishingIdeas(llm: LlmDeps, projectId: string, script: Script): Promise<Ideas> {
  const narration = script.scenes.flatMap((s) => s.narration).join(" ").slice(0, 40_000);
  const result = await callModel(llm, {
    purpose: `publish:${projectId}`,
    projectId,
    system: SYSTEM,
    prompt: `Documentary: ${script.title}
Narration:
${narration}

Write what is needed to publish this video on YouTube, in the language of the narration:
- titles: 5 titles that raise curiosity while saying clearly what the video is about, none
  promising anything the narration does not deliver, under 70 characters;
- hook: the first 2 or 3 sentences of the description, under 300 characters, which make a
  viewer want to watch; no hashtags, links or "in this video";
- hashtags: 3 to 5 hashtags, the most specific first;
- tags: 10 to 15 search phrases a viewer might type, without #;
- thumbnails: 3 ideas, each with 2 to 5 words of text and one dominant picture, readable small,
  which add to the title rather than repeat it; "number" is a short striking figure the
  narration states, written as on screen (such as "99%"), or "";
- pinnedComment: a short comment inviting a real discussion about the subject.
Use only what the narration says.`,
    schema: answerSchema,
    maxOutputTokens: 8_000,
  });
  return cleaned(result.data, narration);
}
