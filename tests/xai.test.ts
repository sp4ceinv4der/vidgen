import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test, type TestContext } from "node:test";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import { generations } from "../src/db/schema.ts";
import { runTool } from "../src/ffmpeg.ts";
import { GENERATED_LABEL, mediaReference, resolveMedia } from "../src/media/library.ts";
import { ROOT_DIR } from "../src/paths.ts";
import { setVideoSettings } from "../src/pricing/budget.ts";
import { scriptSchema } from "../src/production/script.ts";
import { ProviderError } from "../src/providers/types.ts";
import { XaiVideoProvider } from "../src/providers/xai.ts";
import { requestVideo, reviewClip } from "../src/services/generation.ts";
import { createProject } from "../src/services/projects.ts";
import { testScript } from "./helpers.ts";

// Every request here is answered by a stand-in; nothing reaches xAI.
const REQUEST = { prompt: "A canal at dawn", durationSeconds: 5, resolution: "720p", aspectRatio: "16:9" } as const;
const MODEL = "grok-imagine-video-1.5-lite";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("xAI video provider", () => {
  const provider = (fetcher: typeof fetch) => new XaiVideoProvider({ apiKey: () => "test-key", dataDir: ".", fetcher });

  test("asks for silent video and reports the cost xAI charged", async () => {
    let sent: Record<string, unknown> = {};
    const xai = provider(async (url, init) => {
      if (init?.method === "POST") {
        sent = JSON.parse(init.body as string);
        return json({ request_id: "r1" });
      }
      assert.equal(String(url), "https://api.x.ai/v1/videos/r1");
      return json({ status: "done", video: { url: "https://x/v.mp4", respect_moderation: true }, usage: { cost_in_usd_ticks: 1_000_000_000 } });
    });
    assert.deepEqual(await xai.generate(MODEL, REQUEST), { jobId: "r1" });
    assert.equal(sent.generate_audio, false);
    assert.equal(sent.duration, 5);
    assert.deepEqual(await xai.getStatus("r1"), { state: "succeeded", costUsd: 0.1 });
  });

  test("only calls certain not to have started anything are marked unbilled", async () => {
    const outcome = async (status: number) => {
      const error = await provider(async () => json({ error: "no" }, status)).generate(MODEL, REQUEST).catch((e) => e);
      assert.ok(error instanceof ProviderError);
      return [error.accepted, error.retryable];
    };
    assert.deepEqual(await outcome(401), ["no", false]);
    assert.deepEqual(await outcome(429), ["no", true]);
    assert.deepEqual(await outcome(500), ["unknown", false]);
  });

  test("a video withheld by moderation counts as failed", async () => {
    const xai = provider(async () => json({ status: "done", video: { url: "", respect_moderation: false } }));
    assert.equal((await xai.getStatus("r1")).state, "failed");
  });

  async function setUp(t: TestContext) {
    const dataDir = mkdtempSync(path.join(tmpdir(), "xai test "));
    const clip = path.join(dataDir, "made.mp4");
    await runTool("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=320x180:d=1", "-c:v", "libx264", "-preset", "ultrafast", clip]);
    let submitted = 0;
    const fetching = t.mock.method(globalThis, "fetch", async (url: string | URL, init?: RequestInit) => {
      if (init?.method === "POST") return json({ request_id: `r${++submitted}` });
      if (String(url).startsWith("https://api.x.ai")) {
        return json({ status: "done", video: { url: "https://example.com/v.mp4" }, usage: { cost_in_usd_ticks: 1_000_000_000 } });
      }
      return new Response(readFileSync(clip));
    });
    const app = createApp({ dataDir, pollMs: 0 });
    app.llm.credentials.set("xai", "test-key-123456");
    t.after(() => {
      app.close();
      rmSync(dataDir, { recursive: true, force: true });
    });
    const projectId = createProject(app.db, dataDir, { title: "Test", topic: "Test" }).id;
    const generate = async () => {
      const { generation } = await requestVideo(app, projectId, REQUEST, { provider: "xai" });
      await app.worker.run({ untilIdle: true });
      return app.db.select().from(generations).where(eq(generations.id, generation.id)).get()!;
    };
    return { app, dataDir, projectId, generate, fetching, submitted: () => submitted };
  }

  test("is never chosen unless named", async (t) => {
    const { app, projectId } = await setUp(t);
    const { generation } = await requestVideo(app, projectId, REQUEST);
    assert.equal(generation.provider, "fake");
  });

  test("a clip is generated, then usable only once approved, with its label", async (t) => {
    const { app, dataDir, generate } = await setUp(t);
    const made = await generate();
    assert.equal(made.status, "succeeded", made.error ?? "");
    assert.equal(made.estimatedMicros, 100_000);
    assert.equal(made.actualMicros, 100_000);
    assert.equal(made.reviewStatus, "needs_review");

    const item = (await reviewClip(app, made.id, "approved"))!;
    const script = testScript("generated");
    script.scenes[0]!.visual = scriptSchema.shape.scenes.element.shape.visual.parse({ template: "clip", source: mediaReference(item) });
    const visual = resolveMedia(app.db, dataDir, script).scenes[0]!.visual;
    assert.equal(visual.template === "clip" && visual.label, GENERATED_LABEL);

    await reviewClip(app, made.id, "rejected");
    assert.throws(() => resolveMedia(app.db, dataDir, script), /not approved/);
  });

  test("keeps to the clip and spending limits of a documentary", async (t) => {
    const { app, generate, submitted } = await setUp(t);
    setVideoSettings(app.db, { maxApprovedClipsPerProject: 0, maxUsdPerProject: 0.15 });
    const made = await generate();
    await assert.rejects(reviewClip(app, made.id, "approved"), /most allowed/);
    const refused = await generate();
    assert.match(refused.error!, /Project video budget \$0\.15/);
    assert.equal(submitted(), 1);
  });
});

test("the key command saves a typed key and refuses an empty one", async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "key test "));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const run = (input: string) =>
    spawnSync(process.execPath, ["src/cli.ts", "key", "xai"], {
      cwd: ROOT_DIR,
      env: { ...process.env, DOCUMENTARY_DATA_DIR: dataDir },
      input,
      encoding: "utf8",
    });
  assert.equal(run("").status, 1);
  const saved = run("dummy-key-123456\n");
  assert.equal(saved.status, 0, saved.stderr);
  assert.ok(!saved.stdout.includes("dummy-key"), "the key must not be echoed");
  assert.equal(JSON.parse(readFileSync(path.join(dataDir, "secrets.json"), "utf8")).xai, "dummy-key-123456");
});
