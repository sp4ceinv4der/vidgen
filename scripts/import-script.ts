// Imports a written script into the app as a new project with a DRAFT script version.
// It is not approved and not fact-checked: the owner reviews and approves it in the interface.
// Usage: node scripts/import-script.ts <script.json>
// The file: { title, summary, topic, facts: [{id, kind, statement, source, quote?}], chapters: [{title, notes, paragraphs: [{text, facts}]}] }
import { readFileSync } from "node:fs";
import path from "node:path";
import { openDatabase } from "../src/db/client.ts";
import { resolveDataDir } from "../src/paths.ts";
import { importDraft, type DraftInput } from "../src/scriptwriting/import.ts";

const file = process.argv[2];
if (!file) throw new Error("Usage: node scripts/import-script.ts <script.json>");
const input = JSON.parse(readFileSync(path.resolve(file), "utf8")) as DraftInput;
const dataDir = resolveDataDir();
const result = importDraft(openDatabase(dataDir), dataDir, input, "written-in-claude-code");
console.log(`project ${result.projectId}  "${input.title}"  ${result.chapters} chapters, ${result.words} words (draft v1)`);
