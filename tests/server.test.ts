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

test("an imported draft script opens, and a documentary can be removed with its files", async () => {
  const context = testApp();
  const server = buildServer(context.app);
  try {
    const { scriptChapters, scriptVersions } = await import("../src/db/schema.ts");
    const { createProject } = await import("../src/services/projects.ts");
    const database = context.app.scripts.llm.db;
    const project = createProject(database, context.dataDir, { title: "Imported", topic: "A topic" });
    database.insert(scriptVersions).values({ id: "v1", projectId: project.id, runId: null, version: 1, title: "Imported", summary: "s", status: "draft", provider: "imported", model: "m", wordCount: 3, createdAt: 1 }).run();
    database.insert(scriptChapters).values({ id: "c1", versionId: "v1", position: 0, title: "One", paragraphs: [{ text: "Three words here.", facts: [] }], facts: [], notes: "", wordCount: 3 }).run();

    const [listed] = (await server.inject({ url: `${API}/projects` })).json<ProjectSummary[]>();
    assert.equal(listed!.hasScript, true);

    const removed = await server.inject({ method: "DELETE", url: `${API}/projects/${project.id}` });
    assert.equal(removed.statusCode, 200);
    assert.deepEqual((await server.inject({ url: `${API}/projects` })).json(), []);
    assert.equal((await server.inject({ method: "DELETE", url: `${API}/projects/${project.id}` })).statusCode, 404);
  } finally {
    await server.close();
    destroy(context);
  }
});

test("a documentary with paid clips is removed only when forced, and its model calls stay", async () => {
  const context = testApp();
  const server = buildServer(context.app);
  try {
    const { aiCalls, generations } = await import("../src/db/schema.ts");
    const { createProject } = await import("../src/services/projects.ts");
    const db = context.app.scripts.llm.db;
    const project = createProject(db, context.dataDir, { title: "Paid", topic: "T" });
    db.insert(generations).values({ id: "g1", projectId: project.id, provider: "xai", model: "m", simulated: false, request: {}, status: "succeeded", estimatedMicros: 120000, reservedMicros: 0, actualMicros: 120000, createdAt: 1 }).run();
    db.insert(aiCalls).values({ id: "a1", projectId: project.id, provider: "p", model: "m", purpose: "x", billing: "per_token", status: "succeeded", estimatedMicros: 5, reservedMicros: 0, createdAt: 1 } as never).run();

    const refused = await server.inject({ method: "DELETE", url: `${API}/projects/${project.id}` });
    assert.equal(refused.statusCode, 409);
    assert.match(refused.json<{ message: string }>().message, /Remove anyway\?$/);
    const done = await server.inject({ method: "DELETE", url: `${API}/projects/${project.id}?force=1` });
    assert.equal(done.statusCode, 200);
    assert.equal(db.select().from(aiCalls).all().length, 1);
    assert.equal(db.select().from(generations).all().length, 0);
  } finally {
    await server.close();
    destroy(context);
  }
});
