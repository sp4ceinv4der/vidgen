import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import { assets, generations } from "../src/db/schema.ts";
import { JobQueue } from "../src/jobs/queue.ts";
import { projectRelativePath, toAbsolute } from "../src/paths.ts";
import { monthlySpend, setBudgetSettings } from "../src/pricing/budget.ts";
import { estimateCost, toMicros } from "../src/pricing/pricing.ts";
import { FakeVideoProvider } from "../src/providers/fake.ts";
import { ProviderError, type VideoRequest } from "../src/providers/types.ts";
import { requestVideo } from "../src/services/generation.ts";
import { createProject } from "../src/services/projects.ts";

const clip: VideoRequest = { prompt: "A harbour at dawn", durationSeconds: 1, resolution: "720p", aspectRatio: "16:9" };

let dataDir: string;
let app: ReturnType<typeof createApp>;
let projectId: string;

beforeEach(() => {
  // A space in the path catches quoting mistakes.
  dataDir = mkdtempSync(path.join(tmpdir(), "documentary test "));
  app = createApp({ dataDir, pollMs: 0 });
  projectId = createProject(app.db, dataDir, { title: "Test", topic: "Testing" }).id;
});

afterEach(() => {
  app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const generation = (id: string) => app.db.select().from(generations).where(eq(generations.id, id)).get()!;
const drain = () => app.worker.run({ untilIdle: true });

/** Replaces the registered fake provider's behaviour for one test. */
function provider(): FakeVideoProvider {
  return app.registry.get("fake") as FakeVideoProvider;
}

describe("job queue", () => {
  test("deduplicates by idempotency key", () => {
    const first = app.queue.enqueue("x", {}, { idempotencyKey: "k" });
    assert.equal(app.queue.enqueue("x", {}, { idempotencyKey: "k" }).id, first.id);
  });

  test("recovers a job whose worker died, and ignores the stale worker", () => {
    let now = 1_000;
    const queue = new JobQueue(app.db, () => now);
    const { id } = queue.enqueue("x", {});
    queue.claim("dead", 100);
    assert.equal(queue.claim("new", 100), undefined);
    now += 101;
    assert.equal(queue.claim("new", 100)?.id, id);
    queue.succeed(id, "dead");
    assert.equal(queue.get(id)?.status, "running");
  });

  test("backs off, then fails after the last attempt", () => {
    let now = 1_000;
    const queue = new JobQueue(app.db, () => now);
    const { id } = queue.enqueue("x", {}, { maxAttempts: 2 });
    queue.claim("w", 100);
    queue.fail(id, "w", "boom", true);
    assert.equal(queue.claim("w", 100), undefined);
    now += 60_000;
    queue.claim("w", 100);
    queue.fail(id, "w", "boom", true);
    assert.equal(queue.get(id)?.status, "failed");
  });
});

describe("pricing and selection", () => {
  test("uses the newest price already in effect", () => {
    const base = { provider: "p", model: "m", unit: "second", currency: "USD", source: "t", verifiedOn: "2026-01-01" } as const;
    const book = [
      { ...base, price: 1, effectiveDate: "2026-01-01" },
      { ...base, price: 2, effectiveDate: "2026-06-01" },
      { ...base, price: 3, effectiveDate: "2027-01-01" },
    ];
    assert.equal(estimateCost(book, "p", "m", clip, "2026-12-07")?.micros, toMicros(2));
  });

  test("picks the cheapest compatible model and explains rejections", async () => {
    assert.equal((await requestVideo(app, projectId, clip)).generation.model, "fake-fast");
    assert.equal((await requestVideo(app, projectId, { ...clip, resolution: "1080p" })).generation.model, "fake-quality");
    await assert.rejects(requestVideo(app, projectId, { ...clip, durationSeconds: 60 }), /duration exceeds/);
  });

  test("rejects path traversal", () => {
    assert.throws(() => projectRelativePath("abc", "..", "x"), /Unsafe/);
  });
});

describe("video generation", () => {
  test("produces a file and records it with a portable path", async () => {
    const { generation: created, job } = await requestVideo(app, projectId, clip);
    await drain();
    assert.equal(app.queue.get(job.id)?.status, "succeeded");
    const asset = app.db.select().from(assets).get()!;
    assert.equal(asset.relativePath, `projects/${projectId}/assets/${created.id}.mp4`);
    assert.ok(existsSync(toAbsolute(dataDir, asset.relativePath)));
    assert.equal(monthlySpend(app.db, Date.now(), true), toMicros(0.05));
    assert.equal(monthlySpend(app.db, Date.now(), false), 0);
  });

  test("resumes polling after a restart without submitting again", async (t) => {
    const { generation: created } = await requestVideo(app, projectId, clip);
    await app.worker.runOnce();
    assert.equal(generation(created.id).status, "submitted");
    app.close();

    app = createApp({ dataDir, pollMs: 0 });
    const submit = t.mock.method(provider(), "generate");
    await drain();
    assert.equal(submit.mock.callCount(), 0);
    assert.equal(generation(created.id).status, "succeeded");
  });

  test("never resubmits when the submission outcome is unknown", async (t) => {
    const { generation: created, job } = await requestVideo(app, projectId, clip);
    const submit = t.mock.method(provider(), "generate", async () => {
      throw new Error("socket closed");
    });
    await drain();
    assert.equal(submit.mock.callCount(), 1);
    assert.equal(generation(created.id).status, "needs_review");
    assert.equal(app.queue.get(job.id)?.status, "failed");
    assert.equal(monthlySpend(app.db, Date.now(), true), toMicros(0.05));
  });

  test("releases the reservation when the provider rejects the request", async (t) => {
    const { generation: created } = await requestVideo(app, projectId, clip);
    t.mock.method(provider(), "generate", async () => {
      throw new ProviderError("bad prompt", { accepted: "no", retryable: false });
    });
    await drain();
    assert.equal(generation(created.id).status, "failed");
    assert.equal(monthlySpend(app.db, Date.now(), true), 0);
  });

  test("blocks work over the monthly limit before calling the provider", async (t) => {
    setBudgetSettings(app.db, { monthlyLimitUsd: 0.08 });
    const submit = t.mock.method(provider(), "generate");
    await requestVideo(app, projectId, clip);
    const second = await requestVideo(app, projectId, clip);
    await drain();
    assert.equal(submit.mock.callCount(), 1);
    assert.match(app.queue.get(second.job.id)!.lastError!, /Monthly limit/);
  });

  test("enforces the per-project video budget", async () => {
    const capped = createProject(app.db, dataDir, { title: "Capped", topic: "t", videoBudgetUsd: 0.01 }).id;
    const { job } = await requestVideo(app, capped, clip);
    await drain();
    assert.match(app.queue.get(job.id)!.lastError!, /Project video budget/);
  });

  test("a retried job resumes a submitted clip instead of buying it again", async (t) => {
    const { generation: created, job } = await requestVideo(app, projectId, clip);
    await app.worker.runOnce();
    const submit = t.mock.method(provider(), "generate");
    app.queue.claim("w", 60_000);
    app.queue.fail(job.id, "w", "outage", false);

    assert.equal(app.queue.retry(job.id), true);
    await drain();
    assert.equal(submit.mock.callCount(), 0);
    assert.equal(generation(created.id).status, "succeeded");
  });

  test("cancelling during a download leaves job and clip both cancelled", async (t) => {
    const { generation: created, job } = await requestVideo(app, projectId, clip);
    t.mock.method(provider(), "getStatus", async () => ({ state: "succeeded" }));
    t.mock.method(provider(), "download", async (_id: string, _path: string, signal: AbortSignal) => {
      app.queue.cancel(job.id);
      await new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
    });
    // The pending download needs a referenced timer to keep the test process alive.
    const keepAlive = setInterval(() => {}, 1_000);
    t.after(() => clearInterval(keepAlive));
    await drain();
    assert.equal(app.queue.get(job.id)?.status, "cancelled");
    assert.equal(generation(created.id).status, "cancelled");
  });

  test("cancelling a queued job never reaches the provider", async (t) => {
    const submit = t.mock.method(provider(), "generate");
    const { generation: created, job } = await requestVideo(app, projectId, clip);
    app.queue.cancel(job.id);
    await drain();
    assert.equal(submit.mock.callCount(), 0);
    assert.equal(app.queue.get(job.id)?.status, "cancelled");
    assert.equal(generation(created.id).status, "cancelled");
  });
});
