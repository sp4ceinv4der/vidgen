// The whole path through the interface's API: write, fact-check, edit, approve, plan scenes,
// find footage, suggest, send and approve a generated clip, and produce the video. The model,
// search, footage library and speech are stand-ins; FFmpeg is real.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { runTool } from "../src/ffmpeg.ts";
import { Worker } from "../src/jobs/worker.ts";
import { factCheckHandlers } from "../src/scriptwriting/factcheck.ts";
import { scriptHandlers, type ScriptDeps } from "../src/scriptwriting/engine.ts";
import { planningHandlers, type PlanningDeps } from "../src/planning/engine.ts";
import { LlmRegistry, type LlmProvider, type LlmRequest } from "../src/providers/llm/types.ts";
import type { SearchProvider } from "../src/providers/search/types.ts";
import type { StockProvider } from "../src/providers/stock/types.ts";
import { API, type ProductionInfo, type ScenesPage, type ScriptPage } from "../src/server/contract.ts";
import { buildServer } from "../src/server/server.ts";
import { videoJobHandler, VIDEO_SEND_JOB } from "../src/services/generation.ts";
import { destroy, testApp } from "./helpers.ts";

const sentence = (i: number) => `Canal number ${i} was opened to shipping in the year ${1850 + i}.`;
const search: SearchProvider = {
  id: "fake",
  name: "Fake search",
  ready: () => true,
  search: async () =>
    [1, 2, 3].map((i) => ({
      url: `https://example.org/page-${i}`,
      title: `Page ${i}`,
      publisher: "Example",
      text: `${sentence(i)} ${"More background about waterways and trade. ".repeat(8)}`,
    })),
};

const footage = (show: string, from: number, queries: string[], aiPrompt = "") => ({
  title: `Scene ${from}`,
  from,
  to: from,
  transition: "fade",
  show,
  parameters: "",
  shows: queries[0] ?? "",
  queries,
  aiPrompt,
  year: "",
  caption: "",
  card: "Canals",
});

function answer(prompt: string): object {
  if (prompt.includes("search queries")) return { queries: ["canals"] };
  if (prompt.includes("Plan a documentary")) {
    return {
      title: "Canals",
      summary: "A short history.",
      chapters: [1, 2, 3].map((c) => ({
        title: `Chapter ${c}`,
        purpose: "Explain",
        facts: [
          { statement: `Canal ${c} opened.`, kind: "fact", source: `S${c}`, quote: sentence(c) },
          { statement: `Canal ${c} again.`, kind: "fact", source: `S${c}`, quote: sentence(c) },
        ],
      })),
    };
  }
  if (prompt.includes("Fact-check this narration")) {
    return prompt.includes("every ocean")
      ? { issues: [{ paragraph: 1, sentence: "It joined every ocean.", verdict: "unsupported", explanation: "No passage says so.", suggestion: "" }] }
      : { issues: [] };
  }
  if (prompt.includes("Divide these sentences into scenes")) {
    // The first chapter finds footage; the others find none and may be generated.
    return prompt.includes("Chapter 1 of")
      ? { scenes: [footage("footage", 0, ["good ship"])] }
      : { scenes: [footage("footage", 0, ["nothing"], prompt.includes("Chapter 2 of") ? "A quiet canal at dawn" : "")] };
  }
  if (prompt.includes("Score each from 0 to 10")) return { best: 1, scores: [9], reason: "Right subject." };
  return { paragraphs: [{ text: "One canal opened.", facts: ["F1.1"] }], productionNotes: "A map." };
}

test("takes a theme to a finished video through fact-check, approval, footage and a generated clip", { timeout: 240_000 }, async () => {
  const context = testApp();
  const { app, dataDir } = context;
  const clipFile = path.join(dataDir, "library-source.mp4");
  await runTool("ffmpeg", [
    "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=15", "-t", "6",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", clipFile,
  ]);

  const writer: LlmProvider = {
    id: "fake",
    name: "Fake writer",
    billing: "subscription",
    supportsTemperature: false,
    models: [{ id: "model", name: "model" }],
    check: async () => ({ ok: true, message: "ok" }),
    generate: async <T>(request: LlmRequest<T>) => {
      const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
      return { data: request.schema.parse(answer(request.prompt)), model: "model", usage };
    },
  };
  const library: StockProvider = {
    id: "fake",
    name: "Fake library",
    ready: () => true,
    search: async (query, kind) =>
      query.startsWith("good") && kind === "video"
        ? [
            {
              provider: "fake",
              kind,
              pageUrl: "https://library.example/ship",
              fileUrl: "https://library.example/ship.mp4",
              previewUrl: "https://library.example/ship.jpg",
              title: "A ship",
              width: 1280,
              height: 720,
              durationSeconds: 6,
              origin: "stock",
              licence: "cc0",
              credit: "Video: Ann / Library",
            },
          ]
        : [],
  };

  const llm = { ...app.llm, registry: new LlmRegistry().register(writer) };
  llm.db.$client.prepare("insert into settings (key, value) values ('scriptwriting', ?)").run(
    JSON.stringify({ provider: "fake", models: {}, effort: "medium" }),
  );
  const scripts: ScriptDeps = { queue: app.queue, llm, search: [search] };
  const planning: PlanningDeps = {
    ...app.planning,
    llm,
    stock: [library],
    fetcher: (async () => new Response(readFileSync(clipFile), { headers: { "content-type": "video/mp4" } })) as typeof fetch,
  };
  const server = buildServer({ dataDir, scripts, planning });
  const send = async <T = unknown>(method: "GET" | "POST" | "PUT", url: string, payload?: object, status = 200) => {
    const response = await server.inject({ method, url: `${API}${url}`, payload, headers: { host: "localhost:4310" } });
    assert.equal(response.statusCode, status, `${method} ${url}: ${response.body}`);
    return response.json<T>();
  };
  const worker = new Worker(app.queue, { ...scriptHandlers(scripts), ...factCheckHandlers(scripts), ...planningHandlers(planning) });
  const run = async () => {
    while (await worker.runOnce());
  };

  try {
    const sample = await server.inject({ url: `${API}/voices/bm_george/sample`, headers: { host: "localhost:4310" } });
    assert.equal(sample.headers["content-type"], "audio/wav");
    assert.equal(sample.rawPayload.toString("ascii", 0, 4), "RIFF");

    const { id } = await send<{ id: string }>("POST", "/projects", { topic: "Canals", minutes: 3, chapters: 3, voice: "bm_george" });
    await run();

    // Editing adds a version, and an unsupported claim is reported and has to be acknowledged.
    const first = (await send<ScriptPage>("GET", `/projects/${id}/script`)).version!;
    const chapters = first.chapters.map((c, from) => ({
      from,
      title: c.title,
      paragraphs: from === 0 ? [{ text: "It joined every ocean.", facts: ["F1.1"] }] : c.paragraphs,
    }));
    await send("PUT", `/projects/${id}/script`, { version: 1, title: "Canals", chapters });
    await send("PUT", `/projects/${id}/script`, { version: 1, title: "Stale", chapters }, 400);
    await send("POST", `/projects/${id}/scenes/plan`, {}, 400);
    await send("POST", `/projects/${id}/script/factcheck`, { version: 2 });
    await run();
    const checked = await send<ScriptPage>("GET", `/projects/${id}/script`);
    assert.equal(checked.check!.chapters.flatMap((c) => c ?? []).length, 1);
    await send("POST", `/projects/${id}/script/approve`, { version: 2 }, 400);
    await send("POST", `/projects/${id}/script/approve`, { version: 2, acknowledged: true });

    // Footage is used where it is good; elsewhere a clip is only suggested.
    await send("POST", `/projects/${id}/scenes/plan`, {});
    await run();
    let page = await send<ScenesPage>("GET", `/projects/${id}/scenes`);
    assert.equal(page.plan!.status, "done", page.plan!.error ?? "");
    assert.equal(page.voice.id, "bm_george", "the voice chosen at the start is used");
    assert.deepEqual(page.plan!.scenes.map((s) => [s.source, s.template]), [["stock", "clip"], ["animation", "kinetic"], ["animation", "kinetic"]]);
    assert.equal(page.plan!.scenes[0]!.media!.credit, "Video: Ann / Library");
    assert.equal(page.plan!.scenes[1]!.clip!.status, "suggested");
    assert.equal(page.plan!.scenes[2]!.clip, null);
    assert.equal(app.queue.list().filter((j) => j.type.startsWith("video.")).length, 0, "nothing is sent by planning");

    // The simulated provider cannot be used in a video, so the clip is sent but never approved.
    const estimate = await send<{ totalMicros: number; clips: { key: string }[] }>("POST", `/projects/${id}/clips/estimate`, { provider: "fake" });
    assert.equal(estimate.clips.length, 1);
    assert.ok(estimate.totalMicros > 0);
    await send("POST", `/projects/${id}/clips/send`, { provider: "fake", keys: [estimate.clips[0]!.key] });
    const clips = new Worker(app.queue, { [VIDEO_SEND_JOB]: videoJobHandler(app) });
    while (app.queue.pending([VIDEO_SEND_JOB]) > 0) await clips.runOnce();
    page = await send<ScenesPage>("GET", `/projects/${id}/scenes`);
    assert.equal(page.plan!.scenes[1]!.clip!.status, "ready");
    await send("POST", `/projects/${id}/scenes/c2-s1/clip`, { verdict: "approved" }, 400);

    await send("POST", `/projects/${id}/produce`, { width: 320, height: 180, fps: 10 });
    await app.runProduction({ concurrency: 1 });
    const [production] = await send<ProductionInfo[]>("GET", "/production");
    assert.equal(production!.status, "succeeded", production!.failures.join("; "));
    const video = await server.inject({ url: production!.videoUrl!, headers: { host: "localhost:4310" } });
    assert.equal(video.statusCode, 200);
    const description = await server.inject({ url: production!.descriptionUrl!, headers: { host: "localhost:4310" } });
    assert.match(description.body, /Video: Ann \/ Library/);
    assert.ok(production!.quality.some((q) => /standing in/.test(q.message)));
    assert.ok(!production!.quality.some((q) => /could not be measured/.test(q.message)), "loudness was measured");
    const [source] = production!.pictures.map((p) => p.source);
    await send("POST", `/projects/${id}/thumbnail`, { source, words: "One" }, 400);
    await send("POST", `/projects/${id}/thumbnail`, { source: "media/other.jpg", words: "Two words" }, 400);
    await send("POST", `/projects/${id}/thumbnail`, { source, words: "The lost canal" });
    const [withThumbnail] = await send<ProductionInfo[]>("GET", "/production");
    const thumbnail = await server.inject({ url: withThumbnail!.thumbnailUrl!, headers: { host: "localhost:4310" } });
    assert.equal(thumbnail.headers["content-type"], "image/jpeg");
    assert.ok(thumbnail.rawPayload.length > 5_000);
    const secret = await server.inject({ url: "/files/projects/%2e%2e/secrets.json", headers: { host: "localhost:4310" } });
    assert.notEqual(secret.statusCode, 200);
  } finally {
    await server.close();
    destroy(context);
  }
});
