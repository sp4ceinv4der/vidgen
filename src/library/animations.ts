// The shared animation library. Templates are code (src/render), instances are a template plus
// data, timing and output format, and assets are the rendered files.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { animationInstances, animationUsages, assets, projects } from "../db/schema.ts";
import { libraryRelativePath, toAbsolute } from "../paths.ts";
import { probe } from "../production/compose.ts";
import type { SceneRenderSpec } from "../render/page.ts";
import type { SceneRenderer } from "../render/renderer.ts";
import { cuesIn, DESIGN_VERSION, TEMPLATES, type TemplateId, type Visual } from "../render/templates.ts";

export type ReviewStatus = (typeof animationInstances.$inferSelect)["reviewStatus"];

export interface LibraryDeps {
  db: Db;
  dataDir: string;
  renderer: SceneRenderer;
}

export interface Animation {
  contentHash: string;
  templateId: TemplateId;
  templateVersion: number;
  templateFingerprint: string;
  spec: SceneRenderSpec;
}

/** JSON with object keys sorted, so equal data always hashes the same. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, child) =>
    typeof child === "object" && child !== null && !Array.isArray(child)
      ? Object.fromEntries(Object.entries(child).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : child,
  );
}

export function describeAnimation(
  renderer: SceneRenderer,
  visual: Visual,
  sentenceStarts: number[],
  output: { frames: number; fps: number; width: number; height: number },
): Animation {
  const { frames, fps, width, height } = output;
  // Only timings the visual uses count, rounded to the frame they appear on.
  const cues = Object.fromEntries(
    [...new Set(cuesIn(visual))].map((i) => [i, Math.round(sentenceStarts[i]! * fps) / fps]),
  );
  const spec: SceneRenderSpec = { visual, cues, frames, fps, width, height };
  const templateId = visual.template;
  const templateVersion = TEMPLATES[templateId].version;
  const templateFingerprint = renderer.fingerprint(visual);
  const contentHash = createHash("sha256")
    .update(canonicalJson({ designVersion: DESIGN_VERSION, templateId, templateVersion, templateFingerprint, spec }))
    .digest("hex");
  return { contentHash, templateId, templateVersion, templateFingerprint, spec };
}

export function findInstance(db: Db, contentHash: string) {
  return db.select().from(animationInstances).where(eq(animationInstances.contentHash, contentHash)).get();
}

// Long videos check every clip repeatedly; a file is read again only after it has changed.
const hashes = new Map<string, { version: string; hash: string }>();

function fileHashSync(file: string): string {
  const { size, mtimeNs, ctimeNs } = statSync(file, { bigint: true });
  const version = `${size}:${mtimeNs}:${ctimeNs}`;
  const known = hashes.get(file);
  if (known?.version === version) return known.hash;
  const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
  hashes.set(file, { version, hash });
  return hash;
}

async function fileHash(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

/** An identical, successfully rendered, not rejected animation whose file is intact. */
export function findReusable(deps: LibraryDeps, contentHash: string) {
  const instance = findInstance(deps.db, contentHash);
  if (!instance || instance.renderStatus !== "succeeded" || instance.reviewStatus === "rejected") return undefined;
  const asset = deps.db.select().from(assets).where(eq(assets.instanceId, instance.id)).get();
  if (!asset) return undefined;
  const file = toAbsolute(deps.dataDir, asset.relativePath);
  if (!existsSync(file) || statSync(file).size !== asset.sizeBytes || fileHashSync(file) !== asset.fileHash) {
    return undefined;
  }
  return { instance, asset };
}

/** Returns the library file for an animation, rendering it only if no reusable one exists. */
export async function obtainAnimation(
  deps: LibraryDeps,
  animation: Animation,
  metadata: { description: string; tags: string[] },
  signal?: AbortSignal,
) {
  const found = findReusable(deps, animation.contentHash);
  if (found) return { ...found, reused: true };

  const existing = findInstance(deps.db, animation.contentHash);
  if (existing?.reviewStatus === "rejected") throw new Error(`Animation ${existing.id} was rejected`);

  const { contentHash, templateId, templateVersion, templateFingerprint, spec } = animation;
  const id = existing?.id ?? randomUUID();
  const now = Date.now();
  const tags = [...new Set([...(existing?.tags ?? TEMPLATES[templateId].tags), ...metadata.tags])];
  deps.db
    .insert(animationInstances)
    .values({
      id,
      contentHash,
      templateId,
      templateVersion,
      templateFingerprint,
      spec,
      description: metadata.description,
      tags,
      renderStatus: "rendering",
      reviewStatus: "needs_review",
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: animationInstances.contentHash,
      set: { tags, renderStatus: "rendering", error: null, updatedAt: now },
    })
    .run();
  const update = (values: Partial<typeof animationInstances.$inferInsert>) =>
    deps.db.update(animationInstances).set({ ...values, updatedAt: Date.now() }).where(eq(animationInstances.id, id)).run();

  const relativePath = libraryRelativePath("animations", `${contentHash}.mp4`);
  const destination = toAbsolute(deps.dataDir, relativePath);
  const partial = `${destination}.${randomUUID()}.part`;
  const started = Date.now();
  try {
    await mkdir(path.dirname(destination), { recursive: true });
    await deps.renderer.render(spec, partial, signal);
    await verifyClip(partial, spec);
    await rename(partial, destination);
    const row = {
      instanceId: id,
      kind: "video" as const,
      relativePath,
      mimeType: "video/mp4",
      sizeBytes: statSync(destination).size,
      fileHash: await fileHash(destination),
      cacheKey: contentHash,
      metadata: {
        durationSeconds: spec.frames / spec.fps,
        width: spec.width,
        height: spec.height,
        fps: spec.fps,
        renderMs: Date.now() - started,
      },
      createdAt: Date.now(),
    };
    const asset = deps.db.transaction(() => {
      const saved = deps.db
        .insert(assets)
        .values({ id: randomUUID(), ...row })
        .onConflictDoUpdate({ target: assets.relativePath, set: row })
        .returning()
        .get();
      update({ renderStatus: "succeeded" });
      return saved;
    });
    return { instance: findInstance(deps.db, contentHash)!, asset, reused: false };
  } catch (error) {
    update({ renderStatus: "failed", error: error instanceof Error ? error.message : String(error) });
    await rm(partial, { force: true });
    throw error;
  }
}

async function verifyClip(file: string, spec: SceneRenderSpec): Promise<void> {
  const video = (await probe(file)).streams.find((s) => s.codec_type === "video");
  if (video?.width !== spec.width || video.height !== spec.height || Number(video.nb_frames) !== spec.frames) {
    throw new Error(
      `Rendered clip is ${video?.width}x${video?.height} with ${video?.nb_frames} frames; ` +
        `expected ${spec.width}x${spec.height} with ${spec.frames}`,
    );
  }
}

export function recordUsage(db: Db, instanceId: string, projectId: string, sceneKey: string): void {
  const now = Date.now();
  db.insert(animationUsages)
    .values({ instanceId, projectId, sceneKey, firstUsedAt: now, lastUsedAt: now })
    .onConflictDoUpdate({
      target: [animationUsages.instanceId, animationUsages.projectId, animationUsages.sceneKey],
      set: { lastUsedAt: now },
    })
    .run();
}

export function listAnimations(db: Db, filter: { templateId?: string; reviewStatus?: ReviewStatus; tag?: string } = {}) {
  return db
    .select()
    .from(animationInstances)
    .where(
      and(
        filter.templateId ? eq(animationInstances.templateId, filter.templateId) : undefined,
        filter.reviewStatus ? eq(animationInstances.reviewStatus, filter.reviewStatus) : undefined,
      ),
    )
    .orderBy(desc(animationInstances.createdAt))
    .all()
    .filter((instance) => !filter.tag || instance.tags.includes(filter.tag));
}

export function getAnimation(db: Db, id: string) {
  const instance = db.select().from(animationInstances).where(eq(animationInstances.id, id)).get();
  if (!instance) throw new Error(`Unknown animation ${id}`);
  const asset = db.select().from(assets).where(eq(assets.instanceId, id)).get();
  const usages = db
    .select({ projectId: animationUsages.projectId, project: projects.title, sceneKey: animationUsages.sceneKey })
    .from(animationUsages)
    .innerJoin(projects, eq(projects.id, animationUsages.projectId))
    .where(eq(animationUsages.instanceId, id))
    .all();
  return { instance, asset, usages };
}

export function reviewAnimation(db: Db, id: string, reviewStatus: ReviewStatus, note?: string): void {
  const result = db
    .update(animationInstances)
    .set({ reviewStatus, reviewNote: note ?? null, updatedAt: Date.now() })
    .where(eq(animationInstances.id, id))
    .run();
  if (result.changes === 0) throw new Error(`Unknown animation ${id}`);
}
