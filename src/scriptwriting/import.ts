import { randomUUID } from "node:crypto";
import type { Db } from "../db/client.ts";
import { scriptChapters, scriptVersions } from "../db/schema.ts";
import { countWords } from "./model.ts";
import { createProject } from "../services/projects.ts";

interface Fact { id: string; kind: string; statement: string; source: string; quote?: string }
export interface DraftInput {
  title: string;
  summary: string;
  topic: string;
  facts: Fact[];
  chapters: { title: string; notes: string; paragraphs: { text: string; facts: string[] }[] }[];
}

export function importDraft(db: Db, dataDir: string, input: DraftInput, model: string) {
  const known = new Map(input.facts.map((fact) => [fact.id, fact]));

  const versionId = randomUUID();
  const chapters = input.chapters.map((chapter, position) => {
    const ids = [...new Set(chapter.paragraphs.flatMap((p) => p.facts))];
    for (const id of ids) if (!known.has(id)) throw new Error(`Unknown fact ${id} in "${chapter.title}"`);
    return {
      id: randomUUID(),
      versionId,
      position,
      title: chapter.title,
      paragraphs: chapter.paragraphs,
      // References supplied by the writer are unverified. No retrieved source is created.
      facts: ids.map((id) => ({ quote: "", ...known.get(id)! })),
      notes: chapter.notes,
      wordCount: chapter.paragraphs.reduce((sum, p) => sum + countWords(p.text), 0),
    };
  });
  const words = chapters.reduce((sum, c) => sum + c.wordCount, 0);
  return db.transaction(() => {
    const project = createProject(db, dataDir, { title: input.title, topic: input.topic });
    db.insert(scriptVersions)
      .values({
        id: versionId,
        projectId: project.id,
        runId: null,
        version: 1,
        title: input.title,
        summary: input.summary,
        status: "draft",
        provider: "imported",
        model,
        wordCount: words,
        createdAt: Date.now(),
      })
      .run();
    for (const chapter of chapters) db.insert(scriptChapters).values(chapter).run();
    return { projectId: project.id, versionId, chapters: chapters.length, words };
  });
}
