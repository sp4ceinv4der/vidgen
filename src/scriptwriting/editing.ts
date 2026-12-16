// The owner's edits and approval. An edit adds a version; nothing is overwritten.
import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { scriptChapters, scriptVersions } from "../db/schema.ts";
import type { LlmDeps } from "../services/llm.ts";
import { chaptersOf, checkResults } from "./factcheck.ts";
import { countWords, type Fact } from "./model.ts";

export const editSchema = z.object({
  /** The version that was edited; it must still be the latest. */
  version: z.number().int(),
  title: z.string().trim().min(1, "Give the documentary a title").max(200),
  chapters: z
    .array(
      z.object({
        /** Position in the edited version, whose facts and notes this chapter keeps. */
        from: z.number().int().nonnegative(),
        title: z.string().trim().min(1).max(200),
        paragraphs: z.array(z.object({ text: z.string().trim(), facts: z.array(z.string()) })),
      }),
    )
    .min(1, "A script needs at least one chapter"),
});

export function versionsOf(db: Db, projectId: string) {
  return db
    .select()
    .from(scriptVersions)
    .where(eq(scriptVersions.projectId, projectId))
    .orderBy(desc(scriptVersions.version))
    .all();
}

export function saveEdit(llm: LlmDeps, projectId: string, input: unknown): number {
  const edit = editSchema.parse(input);
  const { db } = llm;
  return db.transaction(
    () => {
      const latest = versionsOf(db, projectId)[0];
      if (!latest) throw new Error("There is no script to edit");
      if (latest.version !== edit.version) throw new Error("A newer version exists. Reload the page and edit that one.");
      const previous = chaptersOf({ llm }, latest.id);
      const chapters = edit.chapters.map((chapter) => {
        const source = previous[chapter.from];
        if (!source) throw new Error("Unknown chapter");
        const known = new Set((source.facts as Fact[]).map((f) => f.id));
        const paragraphs = chapter.paragraphs
          .filter((p) => p.text)
          .map((p) => ({ text: p.text, facts: p.facts.filter((id) => known.has(id)) }));
        if (!paragraphs.length) throw new Error(`Chapter "${chapter.title}" has no narration`);
        const wordCount = paragraphs.reduce((sum, p) => sum + countWords(p.text), 0);
        return { title: chapter.title, paragraphs, facts: source.facts, notes: source.notes, wordCount };
      });
      return addVersion(llm, projectId, latest.version, edit.title, chapters);
    },
    { behavior: "immediate" },
  );
}

/** The script as plain text: "# title", then each chapter as "## title" followed by its paragraphs. */
export function scriptToText(llm: LlmDeps, projectId: string, version?: number): { text: string; version: number; title: string } {
  const found = versionsOf(llm.db, projectId).find((v) => version === undefined || v.version === version);
  if (!found) throw new Error("There is no such script version");
  const body = chaptersOf({ llm }, found.id).map((c) => `## ${c.title}\n\n${c.paragraphs.map((p) => p.text).join("\n\n")}`);
  return { text: `# ${found.title}\n\n${body.join("\n\n")}\n`, version: found.version, title: found.title };
}

/**
 * Reads the text format back into an edit of the latest version. Chapters are matched by order,
 * so their number must not change; a paragraph keeps the sources of the one at its place.
 */
export function saveText(llm: LlmDeps, projectId: string, version: number, text: string): number {
  const latest = versionsOf(llm.db, projectId)[0];
  if (!latest) throw new Error("There is no script to replace");
  const previous = chaptersOf({ llm }, latest.id);
  const parts = text.replace(/\r\n?/g, "\n").split(/^## +/m);
  const heading = /^# +(.+)$/m.exec(parts[0]!)?.[1]?.trim();
  if (!heading) throw new Error('The file must begin with a title line: "# Title"');
  const chapters = parts.slice(1).map((part, from) => {
    const [title = "", ...rest] = part.split("\n");
    const paragraphs = rest.join("\n").split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
    return { from, title: title.trim(), paragraphs: paragraphs.map((p, i) => ({ text: p, facts: ((previous[from]?.paragraphs[i]?.facts ?? []) as string[]) })) };
  });
  if (chapters.length !== previous.length) {
    throw new Error(`The script has ${previous.length} chapters but the file has ${chapters.length}. Keep every "## Chapter title" line.`);
  }
  return saveEdit(llm, projectId, { version, title: heading, chapters });
}

type NewChapter = Pick<typeof scriptChapters.$inferInsert, "title" | "paragraphs" | "facts" | "notes" | "wordCount">;

/** A new draft after the version it was made from, which must still be the latest. */
export function addVersion(
  llm: LlmDeps,
  projectId: string,
  from: number,
  title: string,
  chapters: NewChapter[],
  summary?: string,
): number {
  const { db } = llm;
  return db.transaction(() => {
    const latest = versionsOf(db, projectId)[0];
    if (latest?.version !== from) throw new Error("A newer version exists. Reload the page and edit that one.");
    const id = randomUUID();
    db.insert(scriptVersions)
      .values({
        ...latest,
        id,
        version: from + 1,
        title,
        ...(summary && { summary }),
        status: "draft",
        wordCount: chapters.reduce((sum, c) => sum + c.wordCount, 0),
        createdAt: Date.now(),
      })
      .run();
    chapters.forEach((chapter, position) => {
      db.insert(scriptChapters).values({ ...chapter, id: randomUUID(), versionId: id, position }).run();
    });
    return from + 1;
  });
}

/**
 * The owner's approval, which production requires. Claims not checked, or found wanting, have
 * to be acknowledged first.
 */
export function approveVersion(llm: LlmDeps, projectId: string, version: number, acknowledged = false): string {
  const { db } = llm;
  const latest = versionsOf(db, projectId)[0];
  if (!latest || latest.version !== version) throw new Error("Only the latest version can be approved");
  const results = checkResults({ llm }, projectId, latest.id);
  const unchecked = results.filter((r) => r === null).length;
  const issues = results.flatMap((r) => r ?? []).length;
  if ((unchecked || issues) && !acknowledged) {
    const parts = [unchecked && `${unchecked} chapters are not fact-checked`, issues && `${issues} claims are in question`];
    throw new Error(`${parts.filter(Boolean).join(" and ")}. Confirm that you approve it anyway.`);
  }
  db.update(scriptVersions).set({ status: "approved" }).where(eq(scriptVersions.id, latest.id)).run();
  return latest.id;
}
