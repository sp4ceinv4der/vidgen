import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { studioLifecycle, untilStopped } from "../src/studio/lifecycle.ts";
import { runManaged } from "../src/studio/service.ts";

function fixture(t: TestContext) {
  const directory = mkdtempSync(path.join(tmpdir(), "studio-lifecycle-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let status: () => object;
  let bound = false;
  const listen = async (_port: number, report: () => object) => {
    if (bound) throw new Error("occupied");
    bound = true;
    status = report;
    return { close(callback: () => void) { bound = false; callback(); } };
  };
  return {
    directory, listen, status: () => status(), bound: () => bound,
    stop: (id: string) => writeFileSync(path.join(directory, id + ".stop"), ""),
  };
}

test("publishes readiness and holds ownership while active work drains", async (t) => {
  const f = fixture(t);
  const work = Promise.withResolvers<void>();
  const draining = Promise.withResolvers<void>();
  const done = runManaged("agents", "current", null, async () => {
    const { ready, stop } = studioLifecycle()!;
    ready();
    f.stop("current");
    await untilStopped(stop.signal);
    draining.resolve();
    await work.promise;
  }, f);
  await draining.promise;
  assert.deepEqual(f.status(), { id: "current", ready: true, stopping: true });
  assert.equal(f.bound(), true);
  await assert.rejects(runManaged("agents", "duplicate", null, async () => assert.fail(), f), /occupied/);
  work.resolve();
  await done;
  assert.equal(f.bound(), false);
});

test("a stop marker from a stale run with the same PID cannot stop its replacement", async (t) => {
  const f = fixture(t);
  writeFileSync(path.join(f.directory, "agents.json"), JSON.stringify({ id: "old", pid: process.pid }));
  f.stop("old");
  await runManaged("agents", "replacement", null, async () => {
    assert.equal(studioLifecycle()!.stop.signal.aborted, false);
    const record = JSON.parse(readFileSync(path.join(f.directory, "agents.json"), "utf8"));
    assert.equal(record.id, "replacement");
    assert.equal(record.pid, process.pid);
  }, f);
});

test("startup failure releases ownership for a retry", async (t) => {
  const f = fixture(t);
  await assert.rejects(runManaged("mcp", "failed", 8787, async () => {
    assert.deepEqual(f.status(), { id: "failed", ready: false, stopping: false });
    throw new Error("startup failed");
  }, f), /startup failed/);
  assert.equal(f.bound(), false);
  await runManaged("mcp", "retry", 8787, async () => {
    studioLifecycle()!.ready();
    assert.deepEqual(f.status(), { id: "retry", ready: true, stopping: false });
  }, f);
});

test("a stop request made before startup prevents the service from running", async (t) => {
  const f = fixture(t);
  f.stop("cancelled");
  await runManaged("studio", "cancelled", 4310, async () => assert.fail(), f);
  assert.equal(f.bound(), false);
});
