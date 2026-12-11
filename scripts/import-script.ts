// Imports a written script into the app as a new project with a DRAFT script version.
// It is not approved and not fact-checked: the owner reviews and approves it in the interface.
// Usage: node scripts/import-script.ts <script.json>
// The file: { title, summary, topic, facts: [{id, kind, statement, source, quote?}], chapters: [{title, notes, paragraphs: [{text, facts}]}] }
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { openDatabase } from "../src/db/client.ts";
import { scriptChapters, scriptVersions } from "../src/db/schema.ts";
import { countWords } from "../src/scriptwriting/model.ts";
import { createProject } from "../src/services/projects.ts";
import { resolveDataDir } from "../src/paths.ts";

interface Fact { id: string; kind: string; statement: string; source: string; quote?: string }
interface Input {
  title: string;
  summary: string;
  topic: string;
  facts: Fact[];
  chapters: { title: string; notes: string; paragraphs: { text: string; facts: string[] }[] }[];
}

const file = process.argv[2];
if (!file) throw new Error("Usage: node scripts/import-script.ts <script.json>");
const input = JSON.parse(readFileSync(path.resolve(file), "utf8")) as Input;
const known = new Map(input.facts.map((fact) => [fact.id, fact]));

const dataDir = resolveDataDir();
const db = openDatabase(dataDir);
const project = createProject(db, dataDir, { title: input.title, topic: input.topic });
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
    // The quote stays empty: the source page has not been retrieved into the app, so the fact check
    // cannot confirm it. The statement is what the narration relies on.
    facts: ids.map((id) => ({ quote: "", ...known.get(id)! })),
    notes: chapter.notes,
    wordCount: chapter.paragraphs.reduce((sum, p) => sum + countWords(p.text), 0),
  };
});
db.transaction(() => {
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
      model: "written-in-claude-code",
      wordCount: chapters.reduce((sum, c) => sum + c.wordCount, 0),
      createdAt: Date.now(),
    })
    .run();
  for (const chapter of chapters) db.insert(scriptChapters).values(chapter).run();
});
console.log(`project ${project.id}  "${input.title}"  ${chapters.length} chapters, ${chapters.reduce((s, c) => s + c.wordCount, 0)} words (draft v1)`);
