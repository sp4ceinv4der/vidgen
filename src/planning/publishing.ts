// The publishing kit of a produced video: its description with the written opening and hashtags,
// and up to three thumbnails made from the pictures it shows.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { listMedia, mediaReference } from "../media/library.ts";
import { projectRelativePath, toAbsolute } from "../paths.ts";
import type { Script } from "../production/script.ts";
import { frameScore, LAYOUTS, makeThumbnail } from "../production/thumbnail.ts";
import { imagePath } from "../render/page.ts";
import { imagesIn } from "../render/templates.ts";
import { CUTOUT_PREFIX } from "./cutouts.ts";
import type { Ideas } from "./ideas.ts";

interface Deps {
  db: Db;
  dataDir: string;
}

export const SLOTS = [1, 2, 3] as const;
/** Pictures compared when choosing for the owner. */
const COMPARED = 30;

export const thumbnailSchema = z.object({
  slot: z.number().int().min(1).max(SLOTS.length).default(1),
  source: z.string(),
  words: z.string().trim().min(1).max(40),
  layout: z.enum(LAYOUTS).default("words"),
  number: z.string().trim().max(8).default(""),
  focus: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).default({ x: 0.68, y: 0.38 }),
});

export type ThumbnailSettings = z.infer<typeof thumbnailSchema>;

/** The written opening, then what production knows to be true of the video, then hashtags. */
export function kitDescription(ideas: Ideas, produced: string): string {
  // The produced description opens with the title, which YouTube shows anyway.
  const body = produced.replace(/\r\n/g, "\n").split("\n\n").slice(1).join("\n\n").trim();
  return [ideas.hook.trim(), body, ideas.hashtags.join(" ")].filter(Boolean).join("\n\n");
}

/** Pictures and footage the video shows, so their credits are already in its description,
    and pictures the owner added. */
export function thumbnailPictures(db: Db, script: Script) {
  const shown = new Set(script.scenes.flatMap((s) => (s.visual.template === "clip" ? [s.visual.source] : imagesIn(s.visual))));
  return listMedia(db)
    .filter((m) => m.kind !== "audio" && !m.description.startsWith(CUTOUT_PREFIX) && (shown.has(mediaReference(m)) || m.origin === "own"))
    .map((m) => ({ source: mediaReference(m), title: m.description }));
}

const thumbnailPath = (projectId: string, slot: number) =>
  projectRelativePath(projectId, "renders", slot === 1 ? "thumbnail.jpg" : `thumbnail-${slot}.jpg`);
const settingsPath = (projectId: string) => projectRelativePath(projectId, "reports", "thumbnails.json");

function savedSettings({ dataDir }: Deps, projectId: string): Record<string, ThumbnailSettings> {
  const file = toAbsolute(dataDir, settingsPath(projectId));
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, ThumbnailSettings>) : {};
}

export function listThumbnails(deps: Deps, projectId: string) {
  const settings = savedSettings(deps, projectId);
  return SLOTS.flatMap((slot) => {
    const relativePath = thumbnailPath(projectId, slot);
    const file = toAbsolute(deps.dataDir, relativePath);
    if (!existsSync(file)) return [];
    return [{ slot, relativePath, modifiedAt: Math.round(statSync(file).mtimeMs), settings: settings[slot] ?? null }];
  });
}

export async function saveThumbnail(deps: Deps, projectId: string, script: Script, input: ThumbnailSettings): Promise<void> {
  const picture = thumbnailPictures(deps.db, script).find((p) => p.source === input.source);
  if (!picture) throw new Error("Choose a picture from this video");
  await makeThumbnail(
    { ...input, picture: imagePath(picture.source, deps.dataDir) },
    toAbsolute(deps.dataDir, thumbnailPath(projectId, input.slot)),
  );
  const file = toAbsolute(deps.dataDir, settingsPath(projectId));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ ...savedSettings(deps, projectId), [input.slot]: input }, null, 2));
}

/** Thumbnail words from a title, when no ideas have been written. */
function titleWords(title: string): string {
  const words = title.split(/\s+/).filter(Boolean).slice(0, 4);
  return words.length > 1 ? words.join(" ") : `Inside ${words[0] ?? "the story"}`;
}

/** Three to choose from: the strongest frames, each laid out differently. */
export async function suggestThumbnails(deps: Deps, projectId: string, script: Script, ideas: Ideas | null): Promise<void> {
  const pictures = thumbnailPictures(deps.db, script).slice(0, COMPARED);
  if (!pictures.length) throw new Error("This video shows no pictures or footage to make a thumbnail from");
  const scored: { source: string; score: number }[] = [];
  for (const { source } of pictures) {
    scored.push({ source, score: await frameScore(imagePath(source, deps.dataDir)) });
  }
  scored.sort((a, b) => b.score - a.score);

  const usable = (ideas?.thumbnails ?? []).filter((t) => {
    const count = t.words.trim().split(/\s+/).length;
    return count >= 2 && count <= 5 && t.words.trim().length <= 40;
  });
  const number = ideas?.thumbnails.find((t) => t.number && t.number.length <= 8)?.number ?? "";
  for (const slot of SLOTS) {
    const layout = slot === 3 ? "pointer" : slot === 2 && number ? "number" : "words";
    await saveThumbnail(
      deps,
      projectId,
      script,
      thumbnailSchema.parse({
        slot,
        source: scored[(slot - 1) % scored.length]!.source,
        words: usable[(slot - 1) % (usable.length || 1)]?.words ?? titleWords(script.title).slice(0, 40),
        layout,
        number: layout === "number" ? number : "",
      }),
    );
  }
}
