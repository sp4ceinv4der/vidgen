import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import { aiCalls } from "../src/db/schema.ts";
import { runTool } from "../src/ffmpeg.ts";
import { listMedia } from "../src/media/library.ts";
import { approveThumbnailArt, generateThumbnailArt, listThumbnailArt, rejectThumbnailArt } from "../src/planning/thumbnail-art.ts";
import { createProject } from "../src/services/projects.ts";
import { readFileSync } from "node:fs";

// Every request is answered by a stand-in; nothing reaches xAI.
async function jpeg(directory: string): Promise<Buffer> {
  const file = path.join(directory, "x.jpg");
  await runTool("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=64x36", "-frames:v", "1", file]);
  return readFileSync(file);
}

describe("generated thumbnail art", () => {
  test("reserves, charges what came back, and reaches the library only when approved", async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), "art-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const app = createApp({ dataDir: dir });
    t.after(() => app.close());
    const project = createProject(app.db, dir, { title: "Canals", topic: "canals" });
    const picture = (await jpeg(dir)).toString("base64");
    let sent: Record<string, unknown> = {};
    const fetcher = (async (_url: unknown, init?: RequestInit) => {
      sent = JSON.parse(init!.body as string);
      return new Response(JSON.stringify({ data: [{ b64_json: picture }, { b64_json: picture }] }));
    }) as typeof fetch;
    const deps = { db: app.db, dataDir: dir, prices: app.llm.prices, apiKey: () => "k", fetcher };

    const names = await generateThumbnailArt(deps, project.id, "A canal lock at dawn", 3, 2);
    assert.equal(sent.n, 3);
    assert.match(String(sent.prompt), /Photorealistic/);
    assert.equal(sent.aspect_ratio, "16:9");
    assert.match(String(sent.prompt), /No text/);
    assert.equal(names.length, 2);
    assert.ok(names.every((n) => n.startsWith("s2-")));
    assert.deepEqual(listThumbnailArt(dir, project.id).map((c) => c.slot), [2, 2]);
    const call = app.db.select().from(aiCalls).where(eq(aiCalls.projectId, project.id)).get()!;
    assert.equal(call.status, "succeeded");
    assert.equal(call.estimatedMicros, 120_000);
    assert.equal(call.actualMicros, 80_000);

    assert.equal(listMedia(app.db).length, 0);
    const item = await approveThumbnailArt(deps, project.id, names[0]!, "A canal lock");
    assert.equal(item.origin, "generated");
    assert.equal(item.licence, "ai-generated");
    await rejectThumbnailArt(dir, project.id, names[1]!);
    assert.deepEqual(listThumbnailArt(dir, project.id), []);
  });

  test("an uncertain failure keeps the money held and is not resent unasked", async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), "art-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const app = createApp({ dataDir: dir });
    t.after(() => app.close());
    const project = createProject(app.db, dir, { title: "Canals", topic: "canals" });
    let sends = 0;
    const fetcher = (async () => {
      sends++;
      return new Response("boom", { status: 500 });
    }) as typeof fetch;
    const deps = { db: app.db, dataDir: dir, prices: app.llm.prices, apiKey: () => "k", fetcher };
    await assert.rejects(generateThumbnailArt(deps, project.id, "x", 2), /500/);
    const call = app.db.select().from(aiCalls).where(eq(aiCalls.projectId, project.id)).get()!;
    assert.equal(call.status, "needs_review");
    assert.equal(call.reservedMicros, 80_000);
    assert.equal(sends, 1);
  });

  test("a refused request releases its reservation", async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), "art-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const app = createApp({ dataDir: dir });
    t.after(() => app.close());
    const project = createProject(app.db, dir, { title: "Canals", topic: "canals" });
    const fetcher = (async () => new Response("no", { status: 400 })) as typeof fetch;
    await assert.rejects(generateThumbnailArt({ db: app.db, dataDir: dir, prices: app.llm.prices, apiKey: () => "k", fetcher }, project.id, "x", 1));
    const call = app.db.select().from(aiCalls).where(eq(aiCalls.projectId, project.id)).get()!;
    assert.deepEqual([call.status, call.reservedMicros], ["failed", 0]);
  });
});
