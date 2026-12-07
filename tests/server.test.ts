import assert from "node:assert/strict";
import { test } from "node:test";
import { startProduction } from "../src/production/pipeline.ts";
import { API, type JobUpdate, type ProjectSummary } from "../src/server/contract.ts";
import { buildServer } from "../src/server/server.ts";
import { destroy, OUTPUT, testApp, testScript } from "./helpers.ts";

test("lists projects with their production state, for local hosts only", async () => {
  const context = testApp();
  const server = buildServer(context.app);
  try {
    const get = (host: string) => server.inject({ url: `${API}/projects`, headers: { host } });
    assert.deepEqual((await get("localhost:4310")).json(), []);
    startProduction(context.app.production, testScript("canals"), OUTPUT);

    const [project] = (await get("127.0.0.1:4310")).json<ProjectSummary[]>();
    assert.equal(project!.title, "canals");
    assert.equal(project!.sceneCount, 2);
    assert.equal(project!.state, "unfinished"); // queued, but no worker holds it

    assert.equal((await get("evil.example")).statusCode, 403);
  } finally {
    await server.close();
    destroy(context);
  }
});

test("streams job events as they happen and closes with a client attached", async () => {
  const context = testApp();
  const server = buildServer({ ...context.app, tickMs: 10 });
  try {
    const url = await server.listen({ host: "127.0.0.1", port: 0 });
    const response = await fetch(`${url}${API}/events`, { signal: AbortSignal.timeout(5_000) });
    const job = startProduction(context.app.production, testScript("canals"), OUTPUT);

    let received = "";
    for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
      received += chunk;
      if (received.includes("data: ")) break;
    }
    const update = JSON.parse(/^data: (.*)$/m.exec(received)![1]!) as JobUpdate;
    assert.equal(update.jobId, job.id);
    assert.equal(update.type, "queued");
    assert.equal(update.projectId, (job.payload as { projectId: string }).projectId);
  } finally {
    await server.close();
    destroy(context);
  }
});
