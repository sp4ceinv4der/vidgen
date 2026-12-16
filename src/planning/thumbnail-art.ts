// Generated backgrounds for thumbnails (Grok Imagine). Paid, so only on request: the cost is
// reserved first, nothing is sent again after an uncertain outcome, and a picture reaches the
// media library, and so a thumbnail, only when the owner approves it.
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { aiCalls } from "../db/schema.ts";
import { addMedia, type Media } from "../media/library.ts";
import { projectRelativePath, toAbsolute } from "../paths.ts";
import { BudgetExceededError, reserveAiCall } from "../pricing/budget.ts";
import { imageCost, type PriceBook } from "../pricing/pricing.ts";
import { IMAGE_MODEL, ImageError, MAX_IMAGES, xaiImages } from "../providers/xai-image.ts";
import type { Ideas } from "./ideas.ts";

/** Marks approved pictures in the media library as thumbnail material. */
export const THUMBNAIL_ART_PREFIX = "Thumbnail art: ";
/** Marks approved pictures made to be cut out for cut-out scenes (planes, travellers, vehicles). */
export const CUTOUT_ART_PREFIX = "Generated for cut-outs: ";
/** thumbnail: a background for a thumbnail. cutout: one subject on plain white, to be cut out. */
export type ArtKind = "thumbnail" | "cutout";
export const ART_CREDIT = "Generated with xAI Grok Imagine";

export interface ArtDeps {
  db: Db;
  dataDir: string;
  prices: PriceBook;
  apiKey: () => string | undefined;
  fetcher?: typeof fetch;
}

const folder = (projectId: string, kind: ArtKind = "thumbnail") => projectRelativePath(projectId, "assets", kind === "cutout" ? "cutout-art" : "thumbnail-art");
const inFlight = new Set<string>();

/** What the picture should be, for the model: one subject, room for words, no text of its own. */
export function artPrompt(subject: string): string {
  return `${subject.trim().replace(/\.?$/, ".")} Photorealistic cinematic still for a documentary thumbnail: sharp detail, \
natural film grain, high contrast, rich saturated colour, one clear focal point, readable when very small, \
the left third darker and uncluttered. No text, letters, numbers, logos, watermarks, borders or \
recognisable real people.`;
}

/**
 * One subject for a cut-out scene: whole, from the side, on plain white so the cut-out model can
 * lift it cleanly, and with no livery, logo or face that could pass for a real airline or person.
 */
export function cutoutPrompt(subject: string): string {
  return `${subject.trim().replace(/\.?$/, ".")} Photorealistic photograph of this one subject, whole and uncropped \
with space around it, centred on a plain pure white background, even soft studio light, sharp edges, no shadow \
on the background. No text, letters, numbers, logos, airline liveries, flags, watermarks or recognisable real people.`;
}

/** The thumbnail ideas' pictures, or the title when none were written. */
export function artSubjects(ideas: Ideas | null, title: string): string[] {
  const pictures = (ideas?.thumbnails ?? []).map((t) => t.picture.trim()).filter(Boolean);
  return pictures.length ? pictures : [title];
}

export function estimateArt(prices: PriceBook, count: number): number | undefined {
  return imageCost(prices, "xai", IMAGE_MODEL, count);
}

/** Sends one paid request for `count` pictures and keeps them as candidates. Returns their names. */
export async function generateThumbnailArt(
  deps: ArtDeps,
  projectId: string,
  subject: string,
  count: number,
  /** The combination the pictures are for; 0 when none. */
  slot = 0,
  kind: ArtKind = "thumbnail",
): Promise<string[]> {
  if (!Number.isInteger(count) || count < 1 || count > MAX_IMAGES) throw new Error(`Ask for 1 to ${MAX_IMAGES} pictures`);
  const secret = deps.apiKey();
  if (!secret) throw new Error("Generated thumbnails need an xAI API key. Add it in Settings.");
  const estimate = estimateArt(deps.prices, count);
  if (estimate === undefined) throw new Error(`No price for xai ${IMAGE_MODEL} in config/pricing.json.`);
  if (inFlight.has(projectId)) throw new Error("Pictures for this documentary are already being generated");

  const purpose = `${kind === "cutout" ? "cutout-art" : "thumbnail-art"}:${projectId}`;
  // A request that was interrupted may have been charged: stop once, so it is not repeated unasked.
  const interrupted = deps.db
    .update(aiCalls)
    .set({ status: "needs_review", error: "Interrupted" })
    .where(and(eq(aiCalls.purpose, purpose), eq(aiCalls.status, "reserved")))
    .run();
  if (interrupted.changes > 0) {
    throw new Error("An earlier picture request was interrupted and may have been charged. Check the xAI console, then try again.");
  }

  const id = randomUUID();
  inFlight.add(projectId);
  try {
    try {
      reserveAiCall(deps.db, { id, projectId, provider: "xai", model: IMAGE_MODEL, purpose, billing: "per_token", estimatedMicros: estimate });
    } catch (error) {
      if (error instanceof BudgetExceededError) throw new Error(error.message);
      throw error;
    }
    const record = (values: Partial<typeof aiCalls.$inferInsert>) =>
      deps.db.update(aiCalls).set({ ...values, completedAt: Date.now() }).where(eq(aiCalls.id, id)).run();
    let images;
    try {
      images = await xaiImages({ prompt: kind === "cutout" ? cutoutPrompt(subject) : artPrompt(subject), count, apiKey: secret }, deps.fetcher);
    } catch (error) {
      if (!(error instanceof ImageError)) throw error;
      record(
        error.maybeBilled
          ? { status: "needs_review", error: error.message }
          : { status: "failed", reservedMicros: 0, actualMicros: 0, error: error.message },
      );
      throw error;
    }
    // Only the pictures that came back are charged.
    record({ status: "succeeded", actualMicros: estimateArt(deps.prices, images.length) ?? estimate });

    const directory = toAbsolute(deps.dataDir, folder(projectId, kind));
    await mkdir(directory, { recursive: true });
    const names: string[] = [];
    for (const [i, { bytes, extension }] of images.entries()) {
      const name = `s${slot}-${id}-${i + 1}.${extension}`;
      await writeFile(path.join(directory, `${name}.part`), bytes);
      await rename(path.join(directory, `${name}.part`), path.join(directory, name));
      names.push(name);
    }
    return names;
  } finally {
    inFlight.delete(projectId);
  }
}

/** Pictures generated and waiting for a decision. */
export function listThumbnailArt(dataDir: string, projectId: string, kind: ArtKind = "thumbnail"): { name: string; relativePath: string; slot: number }[] {
  const directory = toAbsolute(dataDir, folder(projectId, kind));
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((n) => /\.(jpg|png)$/.test(n))
    .sort()
    .map((name) => ({ name, relativePath: `${folder(projectId, kind)}/${name}`, slot: Number(/^s(\d)-/.exec(name)?.[1] ?? 0) }));
}

function candidate(dataDir: string, projectId: string, name: string, kind: ArtKind = "thumbnail"): string {
  if (!listThumbnailArt(dataDir, projectId, kind).some((c) => c.name === name)) throw new Error(`No waiting picture called ${name}`);
  return toAbsolute(dataDir, `${folder(projectId, kind)}/${name}`);
}

/** Moves an approved picture into the media library as generated material. */
export async function approveThumbnailArt(
  deps: Pick<ArtDeps, "db" | "dataDir">,
  projectId: string,
  name: string,
  subject: string,
  kind: ArtKind = "thumbnail",
): Promise<Media> {
  const file = candidate(deps.dataDir, projectId, name, kind);
  const prefix = kind === "cutout" ? CUTOUT_ART_PREFIX : THUMBNAIL_ART_PREFIX;
  const item = await addMedia(deps, file, {
    origin: "generated",
    licence: "ai-generated",
    credit: ART_CREDIT,
    description: `${prefix}${subject.trim().slice(0, 200) || "generated picture"}`,
  });
  await rm(file, { force: true });
  return item;
}

export async function rejectThumbnailArt(dataDir: string, projectId: string, name: string, kind: ArtKind = "thumbnail"): Promise<void> {
  await rm(candidate(dataDir, projectId, name, kind), { force: true });
}
