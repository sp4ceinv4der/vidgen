import assert from "node:assert/strict";
import { test } from "node:test";
import { aiCalls } from "../src/db/schema.ts";
import { Worker } from "../src/jobs/worker.ts";
import { LlmError, LlmRegistry, type LlmProvider, type LlmRequest } from "../src/providers/llm/types.ts";
import type { Found, SearchProvider } from "../src/providers/search/types.ts";
import { gatherSources, quoteAppears } from "../src/research/research.ts";
import { retryScript, scriptHandlers, type ScriptDeps } from "../src/scriptwriting/engine.ts";
import { API, type ProjectSummary, type ScriptPage } from "../src/server/contract.ts";
import { buildServer } from "../src/server/server.ts";
import { destroy, testApp } from "./helpers.ts";

// No test here reaches a real model or a real search service.

const sentence = (i: number) => `Canal number ${i} was opened to shipping in the year ${1850 + i}.`;
const page = (i: number): Found => ({
  url: `https://example.org/page-${i}`,
  title: `Page ${i}`,
  publisher: "Example",
  text: `${sentence(i)} ${"More background about waterways and trade. ".repeat(8)}`,
});

const search: SearchProvider = {
  id: "fake",
  name: "Fake search",
  ready: () => true,
  search: async () => [1, 2, 3, 4, 5, 6].map(page),
};

const OUTLINE = {
  title: "How canals changed trade",
  summary: "A short history.",
  chapters: [1, 2, 3].map((c) => ({
    title: `Chapter ${c}`,
    purpose: "Explain",
    facts: [
      { statement: `Canal ${c} opened.`, kind: "fact", source: `S${c}`, quote: sentence(c) },
      { statement: `Canal ${c + 3} opened.`, kind: "estimate", source: `S${c + 3}`, quote: sentence(c + 3) },
      { statement: "Invented.", kind: "fact", source: `S${c}`, quote: "This sentence appears in no source at all." },
    ],
  })),
};

/** Answers each stage; `failures` are thrown first, one per matching call. */
function writer(billing: LlmProvider["billing"], failures: { match: RegExp; error: LlmError }[] = []) {
  const prompts: string[] = [];
  const provider: LlmProvider = {
    id: "fake",
    name: "Fake writer",
    billing,
    supportsTemperature: false,
    models: [{ id: "claude-sonnet-5-5", name: "model" }],
    check: async () => ({ ok: true, message: "ok" }),
    generate: async <T>(request: LlmRequest<T>) => {
      prompts.push(request.prompt);
      const failure = failures.findIndex((f) => f.match.test(request.prompt));
      if (failure >= 0) throw failures.splice(failure, 1)[0]!.error;
      const answer = request.prompt.includes("search queries")
        ? { queries: ["canals", "canal trade"] }
        : request.prompt.includes("Plan a documentary")
          ? OUTLINE
          : {
              paragraphs: [{ text: "One canal opened. Then another did.", facts: ["F1.1", "F9.9"] }],
              productionNotes: "A map.",
            };
      const usage = { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 };
      return { data: request.schema.parse(answer), model: "claude-sonnet-5-5", usage };
    },
  };
  return { provider, prompts };
}

function setUp(billing: LlmProvider["billing"], failures?: Parameters<typeof writer>[1]) {
  const context = testApp();
  const { provider, prompts } = writer(billing, failures);
  const prices = context.app.prices.flatMap((p) => (p.provider === "anthropic" ? [{ ...p, provider: "fake" }] : []));
  const scripts: ScriptDeps = {
    queue: context.app.queue,
    llm: { ...context.app.llm, prices, registry: new LlmRegistry().register(provider) },
    search: [search],
  };
  const server = buildServer({ dataDir: context.dataDir, scripts });
  const send = (method: "GET" | "POST", url: string, payload?: object) =>
    server.inject({ method, url: `${API}${url}`, payload, headers: { host: "localhost:4310" } });
  const worker = new Worker(context.app.queue, scriptHandlers(scripts));
  const run = async () => {
    while (await worker.runOnce());
  };
  const start = async () => {
    const response = await send("POST", "/projects", { topic: "Canals", minutes: 3, chapters: 3, provider: "fake" });
    assert.equal(response.statusCode, 200, response.body);
    return response.json<{ id: string }>().id;
  };
  const read = async (id: string) => (await send("GET", `/projects/${id}/script`)).json<ScriptPage>();
  const close = async () => {
    await server.close();
    destroy(context);
  };
  return { context, scripts, prompts, send, run, start, read, close };
}

test("writes a versioned script from a theme, keeping only facts found in their sources", async () => {
  const { send, run, start, read, close } = setUp("subscription");
  try {
    const id = await start();
    await run();

    const script = await read(id);
    assert.equal(script.run!.status, "done");
    assert.equal(script.run!.discardedFacts, 3);
    assert.equal(script.version!.version, 1);
    assert.equal(script.version!.status, "draft");
    assert.equal(script.version!.chapters.length, 3);
    assert.equal(script.version!.wordCount, 18);
    assert.deepEqual(script.version!.chapters[0]!.facts.map((f) => f.id), ["F1.1", "F1.2"]);
    assert.deepEqual(script.version!.chapters[0]!.paragraphs[0]!.facts, ["F1.1"], "an unknown fact id is dropped");
    assert.equal(script.sources.length, 6);
    assert.equal(script.usage.calls, 5);

    await send("POST", `/projects/${id}/script/generate`);
    await run();
    assert.deepEqual((await read(id)).versions.map((v) => v.version), [2, 1]);

    const [project] = (await send("GET", "/projects")).json<ProjectSummary[]>();
    assert.deepEqual([project!.state, project!.title, project!.wordCount], ["script_ready", OUTLINE.title, 18]);
  } finally {
    await close();
  }
});

test("a script downloads as text and an edited text uploads as a new version", async () => {
  const { send, run, start, read, close } = setUp("subscription");
  try {
    const id = await start();
    await run();
    const download = await send("GET", `/projects/${id}/script.txt`);
    assert.equal(download.statusCode, 200);
    assert.match(download.headers["content-disposition"] as string, /script-v1\.txt/);
    const text = download.body;
    assert.match(text, /^# .+\n\n## Chapter 1\n\n/);

    const edited = text.replace("## Chapter 1", "## Chapter one, renamed").replace(/^# .+$/m, "# A better title");
    const up = await send("POST", `/projects/${id}/script/upload`, { version: 1, text: edited });
    assert.equal(up.statusCode, 200, up.body);
    const script = await read(id);
    assert.equal(script.version!.version, 2);
    assert.equal(script.version!.title, "A better title");
    assert.equal(script.version!.chapters[0]!.title, "Chapter one, renamed");
    assert.deepEqual(script.version!.chapters[0]!.paragraphs[0]!.facts, ["F1.1"], "sources stay with their paragraph");

    const fewer = await send("POST", `/projects/${id}/script/upload`, { version: 2, text: "# T\n\n## Only\n\nOne paragraph." });
    assert.notEqual(fewer.statusCode, 200);
    assert.match(fewer.body, /3 chapters/);
  } finally {
    await close();
  }
});

test("a paid call that may have been billed is repeated only when asked", async () => {
  const lost = { match: /chapter 2, about/, error: new LlmError("Connection lost", { billed: "unknown" }) };
  const { context, scripts, prompts, run, start, read, close } = setUp("per_token", [lost]);
  try {
    const id = await start();
    await run();
    let script = await read(id);
    assert.equal(script.run!.status, "failed");
    assert.equal(script.run!.chaptersDone, 1);
    assert.ok(script.usage.heldMicros > 0);
    const before = prompts.length;

    retryScript(scripts, id);
    await run();
    script = await read(id);
    assert.equal(script.run!.status, "done");
    assert.equal(prompts.length - before, 2, "only the unfinished chapters are written");
    assert.equal(context.app.db.select().from(aiCalls).all().filter((c) => c.status === "needs_review").length, 1);
  } finally {
    await close();
  }
});

test("a call left unfinished by a crash is not sent again by itself", async () => {
  const { context, prompts, run, start, read, close } = setUp("per_token");
  try {
    const id = await start();
    const runId = (context.app.queue.list().at(-1)!.payload as { runId: string }).runId;
    context.app.db
      .insert(aiCalls)
      .values({
        id: "crashed",
        projectId: id,
        provider: "fake",
        model: "claude-sonnet-5-5",
        purpose: `script:${runId}:plan`,
        billing: "per_token",
        status: "reserved",
        estimatedMicros: 1,
        reservedMicros: 1,
        createdAt: Date.now(),
      })
      .run();
    await run();
    assert.equal(prompts.length, 0);
    assert.match((await read(id)).run!.error!, /may have been charged/);
  } finally {
    await close();
  }
});

test("a refused request creates no documentary", async () => {
  const { send, close } = setUp("subscription");
  try {
    assert.equal((await send("POST", "/projects", { topic: "x" })).statusCode, 400);
    assert.equal((await send("POST", "/projects", { topic: "Canals", provider: "gone" })).statusCode, 400);
    assert.deepEqual((await send("GET", "/projects")).json(), []);
  } finally {
    await close();
  }
});

test("research drops duplicates, survives a failing provider and checks quotes exactly", async () => {
  const broken: SearchProvider = {
    id: "broken",
    name: "Broken",
    ready: () => true,
    search: async () => {
      throw new Error("down");
    },
  };
  const { sources, errors } = await gatherSources([search, broken], ["a", "b"]);
  assert.equal(sources.length, 6);
  assert.deepEqual(errors, ["Broken: down"]);

  assert.ok(quoteAppears("canal  number 1 was OPENED", sentence(1)));
  assert.ok(!quoteAppears("Canal number 1 was closed to shipping", sentence(1)));
  assert.ok(!quoteAppears("Canal", sentence(1)), "too short to support anything");
});
