// Honest analytics states and the MCP server running on its own, without the studio UI.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { openDatabase } from "../src/db/client.ts";
import { ROOT_DIR } from "../src/paths.ts";
import { tunnelCommand } from "../src/mcp/workspace.ts";
import { inventory, shift, store } from "../src/youtube/history.ts";
import { reachAvailability, reachBreakdown, reachHistory, retentionAvailability } from "../src/youtube/status.ts";

const VIDEO = "abcdefghijk";
const NOW = Date.parse("2026-12-16T20:00:00Z");

function database(t: { after: (f: () => void) => void }) {
  const dir = mkdtempSync(path.join(tmpdir(), "reach-"));
  const db = openDatabase(dir);
  t.after(() => { db.$client.close(); rmSync(dir, { recursive: true, force: true }); });
  inventory(db, { id: "UC1", title: "Test" }, [{ id: VIDEO, title: "V", published: "2026-12-01T10:00:00Z", seconds: 600, thumbnail: "a" }]);
  return db;
}
const reachRow = (impressions: number, ctr: number) => ({ channel_id: "UC1", video_id: VIDEO, video_thumbnail_impressions: impressions, video_thumbnail_impressions_ctr: ctr });

test("reach data is unavailable, pending, stale or ok, never guessed", (t) => {
  const db = database(t);
  assert.equal(reachAvailability(db, VIDEO, NOW).state, "unavailable");
  assert.match(reachAvailability(db, VIDEO, NOW).reason, /youtube sync/);

  store(db, "", "reachJob", "2026-12-16", "2026-12-16", [{ jobs: 0, downloaded: 0 }]);
  assert.match(reachAvailability(db, VIDEO, NOW).reason, /enable-reach/);

  store(db, "", "reachJob", "2026-12-16", "2026-12-16", [{ jobs: 1, downloaded: 0 }]);
  assert.equal(reachAvailability(db, VIDEO, NOW).state, "pending");

  // The channel row records a delivered day even when this video has no row in it.
  store(db, "", "reach", "2026-12-14", "2026-12-14", []);
  const missing = reachAvailability(db, VIDEO, NOW);
  assert.equal(missing.state, "unavailable");
  assert.match(missing.reason, /none include this video/);

  store(db, VIDEO, "reach", "2026-12-14", "2026-12-14", [reachRow(1000, 0.05)]);
  assert.equal(reachAvailability(db, VIDEO, NOW).state, "ok");
  assert.equal(reachAvailability(db, VIDEO, NOW + 10 * 86_400_000).state, "stale");
  assert.deepEqual(reachHistory(db, VIDEO), [{ date: "2026-12-14", impressions: 1000, ctr: 0.05 }]);

  assert.equal(reachBreakdown(db, VIDEO), null);
  store(db, VIDEO, "reachCombined", "2026-12-14", "2026-12-14", [{ ...reachRow(10, 0.1), traffic_source_type: 3 }]);
  assert.deepEqual(reachBreakdown(db, VIDEO)?.rows[0], { video_thumbnail_impressions: 10, video_thumbnail_impressions_ctr: 0.1, traffic_source_type: 3 });
});

test("retention is unavailable when Google returned nothing, stale when old", (t) => {
  const db = database(t);
  assert.equal(retentionAvailability(db, VIDEO, NOW).state, "unavailable");
  store(db, VIDEO, "retention", "2026-12-01", "2026-12-14", []);
  assert.match(retentionAvailability(db, VIDEO, NOW).reason, /no rows/);
  store(db, VIDEO, "retention", "2026-12-01", "2026-12-14", [{ elapsedVideoTimeRatio: 0.5, audienceWatchRatio: 0.6 }]);
  assert.equal(retentionAvailability(db, VIDEO, NOW).state, "ok");
  assert.equal(retentionAvailability(db, VIDEO, Date.parse(shift("2026-12-14", 30))).state, "stale");
});

test("the tunnel command uses a fixed health port that can be changed", () => {
  delete process.env.TUNNEL_HEALTH_PORT;
  assert.match(tunnelCommand(), /--health\.listen-addr 127\.0\.0\.1:8788$/);
  process.env.TUNNEL_HEALTH_PORT = "9911";
  assert.match(tunnelCommand(), /127\.0\.0\.1:9911$/);
  process.env.TUNNEL_HEALTH_PORT = "nonsense";
  assert.match(tunnelCommand(), /:8788$/);
  delete process.env.TUNNEL_HEALTH_PORT;
});

async function freePort() {
  return new Promise<number>((resolve) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

test("the production MCP server runs on its own, without the studio server", { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "mcp-alone-"));
  const port = await freePort();
  const studioPort = await freePort();
  const child = spawn(process.execPath, [path.join(ROOT_DIR, "src", "mcp", "main.ts")], {
    cwd: ROOT_DIR, stdio: "ignore", env: { ...process.env, DOCUMENTARY_DATA_DIR: dir, MCP_PORT: String(port), DOCUMENTARY_PORT: String(studioPort) },
  });
  t.after(async () => {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  let up = false;
  for (let i = 0; i < 100 && !up; i++) {
    up = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok, () => false);
    if (!up) await new Promise((resolve) => setTimeout(resolve, 300));
  }
  assert.ok(up, "the MCP server did not start");
  // Nothing listens where the studio would.
  await assert.rejects(fetch(`http://127.0.0.1:${studioPort}/`));
  const client = new Client({ name: "alone", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
  assert.equal((await client.listTools()).tools.length, 27);
  const answer = (await client.callTool({ name: "get_project_overview", arguments: {} })) as { content: { text: string }[] };
  assert.equal(JSON.parse(answer.content[0]!.text).count, 0);
  await client.close();
});
