// Pictures and footage brought in from outside the animation templates. Files are named by
// their content, so the same file is stored once, and each carries its licence and credit.
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { copyFile, mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { generations, media } from "../db/schema.ts";
import { libraryRelativePath, toAbsolute } from "../paths.ts";
import { probe } from "../production/compose.ts";
import type { Script } from "../production/script.ts";

/** Shown over generated pictures and footage, so none can pass for a record of real events. */
export const GENERATED_LABEL = "Illustrative reconstruction (AI-generated)";

/** Only these are accepted. Anything else, including unknown terms, is refused. */
export const LICENCES = ["public-domain", "cc0", "cc-by", "pexels", "pixabay", "nasa", "no-known-restrictions", "own", "ai-generated"] as const;

const TYPES: Record<string, "video" | "image" | "audio"> = {
  mp4: "video", mov: "video", webm: "video", jpg: "image", png: "image", mp3: "audio", wav: "audio", m4a: "audio",
};

const infoSchema = z
  .object({
    origin: z.enum(["stock", "archival", "own", "generated"]),
    licence: z.enum(LICENCES, `licence must be one of: ${LICENCES.join(", ")}`),
    /** Shown on screen with the picture or footage. */
    credit: z.string().trim().min(1, "a credit is required"),
    sourceUrl: z.url().optional(),
    description: z.string().trim().min(1, "describe what it shows"),
    generationId: z.string().optional(),
  })
  .superRefine((info, context) => {
    const fail = (message: string) => context.addIssue({ code: "custom", message });
    if ((info.origin === "stock" || info.origin === "archival") && !info.sourceUrl) {
      fail("stock and archival media need the address of the page they came from");
    }
    if ((info.origin === "own") !== (info.licence === "own")) fail("origin and licence \"own\" go together");
    if ((info.origin === "generated") !== (info.licence === "ai-generated")) {
      fail("origin \"generated\" and licence \"ai-generated\" go together");
    }
  });

export type MediaInfo = z.input<typeof infoSchema>;
export type Media = typeof media.$inferSelect;

/** How a script refers to this file. */
export const mediaReference = (item: Pick<Media, "relativePath">) => item.relativePath.replace(/^library\//, "");

/** Copies a file into the library. Adding the same content again returns the first record. */
export async function addMedia(deps: { db: Db; dataDir: string }, file: string, input: MediaInfo): Promise<Media> {
  const info = infoSchema.parse(input);
  const extension = path.extname(file).slice(1).toLowerCase().replace("jpeg", "jpg");
  const kind = TYPES[extension];
  if (!kind) throw new Error(`Unsupported file type; use ${Object.keys(TYPES).join(", ")}`);
  const digest = createHash("sha256");
  await pipeline(createReadStream(file), digest);
  const hash = digest.digest("hex");

  const relativePath = libraryRelativePath("media", `${hash}.${extension}`);
  const destination = toAbsolute(deps.dataDir, relativePath);
  const known = deps.db.select().from(media).where(eq(media.hash, hash)).get();
  if (known && existsSync(toAbsolute(deps.dataDir, known.relativePath))) return known;

  const found = await probe(file);
  const picture = kind === "audio" ? undefined : found.streams.find((s) => s.codec_type === "video");
  if (kind !== "audio" && (!picture?.width || !picture.height)) {
    throw new Error(`No picture could be read from ${path.basename(file)}`);
  }
  if (kind === "audio" && !found.streams.some((s) => s.codec_type === "audio")) {
    throw new Error(`No sound could be read from ${path.basename(file)}`);
  }
  const seconds = Number(found.format.duration);
  if (kind !== "image" && !(seconds > 0)) throw new Error("The file has no readable length");

  await mkdir(path.dirname(destination), { recursive: true });
  const partial = `${destination}.part`;
  try {
    await copyFile(file, partial);
    await rename(partial, destination);
  } finally {
    await rm(partial, { force: true });
  }
  if (known) return known; // The file had gone missing; its record still applies.
  return deps.db
    .insert(media)
    .values({
      ...info,
      hash,
      kind,
      relativePath,
      width: picture?.width ?? 0,
      height: picture?.height ?? 0,
      durationSeconds: kind === "image" ? null : seconds,
      createdAt: Date.now(),
    })
    .returning()
    .get();
}

export function listMedia(db: Db): Media[] {
  return db.select().from(media).orderBy(desc(media.createdAt)).all();
}

function lookUp(db: Db, dataDir: string, reference: string): Media {
  const item = db.select().from(media).where(eq(media.relativePath, `library/${reference}`)).get();
  if (!item || !existsSync(toAbsolute(dataDir, item.relativePath))) {
    throw new Error(`${reference} is not in the media library; add it with \`media add\``);
  }
  if (item.generationId) {
    const generation = db.select().from(generations).where(eq(generations.id, item.generationId)).get();
    if (generation?.reviewStatus !== "approved") throw new Error(`${reference} is a generated clip that is not approved`);
  }
  return item;
}

/** Some library records repeat a name ("Unknown author Unknown author"). */
const tidy = (credit: string) => credit.replace(/(Unknown author)(?:s+)+/gi, "$1");

/**
 * Fills in the credit of every library picture and clip a script uses, plus the label on
 * generated ones. Whatever the script itself says there is replaced.
 */
export function resolveMedia(db: Db, dataDir: string, script: Script): Script {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (typeof value !== "object" || value === null) return value;
    const object = Object.fromEntries(Object.entries(value).map(([key, child]) => [key, walk(child)]));
    if (typeof object.file === "string" && object.file.startsWith("media/")) {
      const item = lookUp(db, dataDir, object.file);
      object.credit = item.origin === "generated" ? `${GENERATED_LABEL}. ${item.credit}` : tidy(item.credit);
    }
    if (object.template === "clip") {
      const item = lookUp(db, dataDir, object.source as string);
      object.credit = tidy(item.credit);
      if (item.origin === "generated") object.label = GENERATED_LABEL;
      else delete object.label;
    }
    return object;
  };
  const music = script.music && { ...script.music, credit: lookUp(db, dataDir, script.music.source).credit };
  return {
    ...script,
    ...(music && { music }),
    scenes: script.scenes.map((scene) => ({ ...scene, visual: walk(scene.visual) as typeof scene.visual })),
  };
}
