// The whole path through the interface's API: write, fact-check, edit, approve, plan scenes,
// find footage, suggest, send and approve a generated clip, and produce the video. The model,
// search, footage library and speech are stand-ins; FFmpeg is real.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { assets } from "../src/db/schema.ts";
import { runTool } from "../src/ffmpeg.ts";
import { Worker } from "../src/jobs/worker.ts";
import { factCheckHandlers } from "../src/scriptwriting/factcheck.ts";
import { scriptHandlers, type ScriptDeps } from "../src/scriptwriting/engine.ts";
import { retellHandlers } from "../src/scriptwriting/retell.ts";
import { planningHandlers, type PlanningDeps } from "../src/planning/engine.ts";
import { LlmRegistry, type LlmProvider, type LlmRequest } from "../src/providers/llm/types.ts";
import type { SearchProvider } from "../src/providers/search/types.ts";
import type { StockProvider } from "../src/providers/stock/types.ts";
import { API, type EditorInfo, type OwnClip, type PackagingInfo, type ProductionInfo, type ScenesPage, type ScriptPage } from "../src/server/contract.ts";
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
  subject: "",
  year: "",
  caption: "",
  card: "Canals",
});

function answer(prompt: string): object {
  if (prompt.includes("A YouTube title and thumbnail combination:")) {
    return { title: "A changed title", words: "Changed words", number: "", subject: "A changed picture", angle: "Sharper" };
  }
  if (prompt.includes("title and thumbnail combinations")) {
    return {
      packages: [
        { title: "The canal story", words: "The lost canal", number: "", subject: "A canal lock at dawn", angle: "Mystery" },
        { title: "Too long", words: "one", number: "", subject: "x", angle: "" },
      ],
    };
  }
  if (prompt.includes("publish this video on YouTube")) {
    return {
      titles: ["The canal story"],
      hook: "One canal changed trade.",
      hashtags: ["# Canal History", "#ships", "#ships"],
      tags: ["canals", "#shipping"],
      thumbnails: [
        { words: "The lost canal", picture: "A ship", number: "9999" },
        { words: "Still open today", picture: "Water", number: "9999" },
      ],
      pinnedComment: "Which canal next?",
    };
  }
  if (prompt.includes("Tell it again as a new video")) {
    assert.match(prompt, /The owner asks: Open with the ships/);
    const chapter = (title: string, facts: string[]) => ({ title, purpose: "Explain", facts });
    return { title: "Canals, told backwards", summary: "Again.", chapters: [chapter("The end first", ["F2.1"]), chapter("Then the rest", ["F1.1"])] };
  }
  if (prompt.includes("A documentary is being told again")) {
    return prompt.includes("Write chapter 1,")
      ? { paragraphs: [{ text: "One canal opened.", facts: ["F2.1", "F9.9"] }], productionNotes: "" }
      : { paragraphs: [{ text: "It joined every ocean.", facts: ["F1.1"] }], productionNotes: "" };
  }
  if (prompt.includes("text-to-video model")) return { prompt: "A cargo ship glides along a canal at dawn" };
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
  if (prompt.includes("There are pictures and clips from earlier work")) {
    return { placements: [{ picture: "R1", scene: "c9-s9" }, { picture: "R1", scene: "c1-s1" }, { picture: "R1", scene: "c2-s1" }] };
  }
  if (prompt.includes("Divide these sentences into scenes")) {
    // The first chapter finds footage; the others find none and may be generated.
    return prompt.includes("Chapter 1 of")
      ? { scenes: [footage("footage", 0, ["good ship"])] }
      : { scenes: [footage("footage", 0, ["nothing"], prompt.includes("Chapter 2 of") ? "A quiet canal at dawn" : "")] };
  }
  if (prompt.includes("Those marked CARD")) {
    const card = (id: number, text: string, highlight: string) => ({ id, kicker: "The twist", lines: [{ text, sentence: 7, highlight }] });
    return { cards: [card(0, "Everyone expects a wall.", "wall"), card(1, "It cost 9999 lives.", "")] };
  }
  if (prompt.includes("Fill in the animation")) {
    return { parameters: JSON.stringify({ source: "Statement", headline: "One canal opened", paragraphs: ["One canal opened to ships."], marks: [{ text: "opened to ships", cue: 0 }] }) };
  }
  if (prompt.includes("Choose the one animation")) return { template: "clipping" };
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
  const worker = new Worker(app.queue, { ...scriptHandlers(scripts), ...factCheckHandlers(scripts), ...retellHandlers(scripts), ...planningHandlers(planning) });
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
    assert.equal(page.plan!.scenes[0]!.query, "good ship", "the search box starts with what the planner looked for");
    assert.equal(page.plan!.scenes[2]!.clip, null);
    assert.equal(app.queue.list().filter((j) => j.type.startsWith("video.")).length, 0, "nothing is sent by planning");

    // Text cards can be rewritten without planning again; a figure the script lacks is refused.
    assert.deepEqual(await send("POST", `/projects/${id}/scenes/cards`, {}), { rewritten: 1 });
    const cards = (await send<ScenesPage>("GET", `/projects/${id}/scenes`)).plan!.scenes;
    assert.deepEqual(cards[1]!.visual.lines, [{ text: "Everyone expects a wall.", cue: 0, highlight: "wall" }]);
    assert.doesNotMatch(JSON.stringify(cards[2]!.visual), /9999/);
    assert.equal(cards[1]!.clip!.status, "suggested", "the suggested clip survives");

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
    assert.deepEqual(withThumbnail!.cost, { clipsMicros: 0, narrationMicros: 0, writingMicros: 0, spentMicros: 0, toComeMicros: 0 });
    const thumbnail = await server.inject({ url: withThumbnail!.thumbnails[0]!.url, headers: { host: "localhost:4310" } });
    assert.equal(thumbnail.headers["content-type"], "image/jpeg");
    assert.ok(thumbnail.rawPayload.length > 5_000);

    // The publishing kit, then three thumbnails drawn from it, one of which can be redrawn.
    await send("POST", `/projects/${id}/publishing-ideas`, {});
    await send("POST", `/projects/${id}/thumbnails`, {});
    const [kit] = await send<ProductionInfo[]>("GET", "/production");
    assert.deepEqual(kit!.ideas!.hashtags, ["#CanalHistory", "#ships"]);
    assert.deepEqual(kit!.ideas!.tags, ["canals", "shipping"]);
    assert.match(kit!.kitDescription!, /^One canal changed trade\.[\s\S]*Sources[\s\S]*#CanalHistory #ships$/);
    assert.deepEqual(
      kit!.thumbnails.map((x) => [x.slot, x.settings!.layout]),
      [[1, "words"], [2, "words"], [3, "pointer"]],
      "a figure the video never states is not drawn",
    );
    await send("POST", `/projects/${id}/thumbnail`, { slot: 2, source, words: "Two words", layout: "number" }, 400);
    await send("POST", `/projects/${id}/thumbnail`, { slot: 2, source, words: "Two words", layout: "number", number: "99%" });
    const [redrawn] = await send<ProductionInfo[]>("GET", "/production");
    assert.equal(redrawn!.thumbnails[1]!.settings!.number, "99%");

    // Combinations: a title with thumbnail words; one that cannot fit a thumbnail is dropped.
    const before = await send<PackagingInfo>("GET", `/projects/${id}/packaging`);
    assert.deepEqual([before.produced, before.packages, before.pictureMicros], [true, [], 40_000]);
    await send("POST", `/projects/${id}/packages`, {});
    const after = await send<PackagingInfo>("GET", `/projects/${id}/packaging`);
    assert.deepEqual(after.packages.map((x) => x.words), ["The lost canal"]);
    // The owner edits a title; Claude rewrites only the part asked for.
    await send("POST", `/projects/${id}/packages/1`, { title: "My own title" });
    await send("POST", `/projects/${id}/packages/1`, { words: "one" }, 400);
    await send("POST", `/projects/${id}/packages/1/revise`, { instruction: "make it sharper", part: "subject" });
    const [revised] = (await send<PackagingInfo>("GET", `/projects/${id}/packaging`)).packages;
    assert.deepEqual([revised!.title, revised!.words, revised!.subject], ["My own title", "The lost canal", "A changed picture"]);
    await send("POST", `/projects/${id}/packages/2`, { title: "x" }, 400);
    // A generated picture waits for its combination; approving it redraws that thumbnail on it.
    const waitingDir = path.join(dataDir, "projects", id, "assets", "thumbnail-art");
    mkdirSync(waitingDir, { recursive: true });
    await runTool("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x180", "-frames:v", "1", path.join(waitingDir, "s1-test-1.jpg")]);
    assert.deepEqual((await send<PackagingInfo>("GET", `/projects/${id}/packaging`)).art.map((x) => [x.name, x.slot]), [["s1-test-1.jpg", 1]]);
    const approved = await send<{ source: string; slot: number }>("POST", `/projects/${id}/thumbnail-art/approve`, { name: "s1-test-1.jpg" });
    assert.equal(approved.slot, 1);
    const [withArt] = await send<ProductionInfo[]>("GET", "/production");
    assert.equal(withArt!.thumbnails.find((x) => x.slot === 1)!.settings!.source, approved.source);
    assert.deepEqual((await send<PackagingInfo>("GET", `/projects/${id}/packaging`)).art, []);
    // Paid pictures need a key; none is set, so nothing is sent.
    await send("POST", `/projects/${id}/thumbnail-art`, { subject: "A canal lock", count: 2 }, 400);
    const secret = await server.inject({ url: "/files/projects/%2e%2e/secrets.json", headers: { host: "localhost:4310" } });
    assert.notEqual(secret.statusCode, 200);

    // Any scene can be given a generated clip instead. It keeps its picture until one is accepted.
    const scene = async () => (await send<ScenesPage>("GET", `/projects/${id}/scenes`)).plan!.scenes[0]!;
    const generate = async () => {
      const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      await send("POST", `/projects/${id}/scenes/c1-s1/replace`, { instructions: "slow drift, no people", image: { mediaType: "image/png", data: pixel } });
      const asked = await scene();
      assert.match(asked.clip!.image ?? "", /^\/files\/projects\/.+\/assets\/example-.+\.png$/);
      assert.equal(asked.clip!.status, "suggested");
      assert.equal(asked.clip!.replacement, true);
      assert.match(asked.clip!.prompt, /cargo ship/);
      await send("POST", `/projects/${id}/clips/send`, { provider: "fake", keys: ["c1-s1"] });
      while (app.queue.pending([VIDEO_SEND_JOB]) > 0) await clips.runOnce();
      assert.equal((await scene()).clip!.status, "ready");
      await send("POST", `/projects/${id}/scenes/c1-s1/replace`, {}, 400);
    };
    const verdict = (value: "approved" | "rejected") => send("POST", `/projects/${id}/scenes/c1-s1/clip`, { verdict: value });
    const latest = () =>
      app.db.$client.prepare("select id, project_id as project from generations order by rowid desc limit 1").get() as {
        id: string;
        project: string;
      };
    const reviewOf = (generation: string) =>
      (app.db.$client.prepare("select review_status as review from generations where id = ?").get(generation) as { review: string }).review;
    // Stands in for a real provider, whose clips may be accepted and are never identical.
    const accept = async (colour: string) => {
      const { id: generation, project } = latest();
      app.db.$client.prepare("update generations set simulated = 0 where id = ?").run(generation);
      await runTool("ffmpeg", [
        "-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${colour}:s=1280x720:r=15:d=4`, "-c:v", "mpeg4",
        path.join(dataDir, "projects", project, "assets", `${generation}.mp4`),
      ]);
      await verdict("approved");
      return generation;
    };

    await generate();
    assert.equal((await scene()).source, "stock");
    await verdict("rejected");
    assert.equal((await scene()).source, "stock", "the footage stays when the new clip is rejected");
    await send("PUT", `/projects/${id}/scenes/c1-s1/prompt`, { prompt: "" });
    assert.equal((await scene()).clip, null);

    await generate();
    const firstClip = await accept("red");
    assert.equal((await scene()).source, "ai");
    // At the limit of approved clips, one can still be swapped for another.
    await send("PUT", "/settings/video", { maxUsdPerProject: 100, maxApprovedClipsPerProject: 1 });
    const shown = (await scene()).media!.url;
    await generate();
    assert.equal((await scene()).media!.url, shown);
    const second = await accept("blue");
    assert.notEqual((await scene()).media!.url, shown);
    assert.deepEqual([reviewOf(firstClip), reviewOf(second)], ["rejected", "approved"]);
    // A clip made earlier can be put back without sending anything, rejected ones included.
    const own = () => send<OwnClip[]>("GET", `/projects/${id}/clips`);
    assert.deepEqual((await own()).map((c) => [c.generationId, c.rejected, c.scene]), [[second, false, 1], [firstClip, true, null]]);
    await send("PUT", `/projects/${id}/scenes/c1-s1/visual`, {});
    assert.equal((await own())[0]!.scene, null);
    await verdict("rejected");
    assert.equal((await own())[0]!.rejected, true, "a rejected clip stays in the list");
    const sent = app.queue.list().length;
    await send("POST", `/projects/${id}/scenes/c1-s1/reuse`, { generationId: second });
    assert.equal((await scene()).source, "ai");
    assert.equal(app.queue.list().length, sent, "reusing sends nothing");
    assert.equal(reviewOf(second), "approved");

    const [paid] = await send<ProductionInfo[]>("GET", "/production");
    assert.ok(paid!.cost.clipsMicros > 0 && paid!.cost.spentMicros === paid!.cost.clipsMicros, "clips that were paid for are counted");

    // The same facts told another way: a new draft, planned with the footage there already is.
    const clipShown = (await scene()).media!.url;
    await send("POST", `/projects/${id}/script/retell`, { wishes: "Open with the ships" });
    await send("POST", `/projects/${id}/script/retell`, {}, 400);
    await run();
    const told = await send<ScriptPage>("GET", `/projects/${id}/script`);
    assert.deepEqual(told.retelling, { running: false, done: 2, total: 2, error: null });
    const retold = told.version!;
    assert.equal(retold.version, 3);
    assert.equal(retold.status, "draft");
    assert.equal(retold.title, "Canals, told backwards");
    assert.deepEqual(retold.chapters.map((c) => c.paragraphs[0]!.facts), [["F2.1"], ["F1.1"]], "unknown facts are dropped");
    await send("POST", `/projects/${id}/script/approve`, { version: 3, acknowledged: true });
    await send("POST", `/projects/${id}/scenes/plan`, {});
    await run();
    const again = (await send<ScenesPage>("GET", `/projects/${id}/scenes`)).plan!;
    assert.equal(again.status, "done", again.error ?? "");
    assert.equal(again.scenes[0]!.source, "ai", "the clip that was paid for is used again");
    assert.equal(again.scenes[0]!.media!.url, clipShown);
    assert.equal(again.scenes[1]!.source, "animation", "a clip is placed once");
    assert.ok(again.scenes.every((s) => s.rendered === null), "the old video's clips are not shown on new scenes");
    // Footage the owner found online is downloaded with its licence, credit and page, and shown in the scene.
    const found = { fileUrl: "https://videos.example/harbour.mp4", pageUrl: "https://videos.example/harbour", licence: "pexels", credit: "Video: Bo / Pexels", description: "A harbour at dawn" };
    await send("POST", `/projects/${id}/scenes/${again.scenes[1]!.key}/found-footage`, { ...found, fileUrl: "http://videos.example/harbour.mp4" }, 400);
    await send("POST", `/projects/${id}/scenes/${again.scenes[1]!.key}/found-footage`, { ...found, licence: "own" }, 400);
    await send("POST", `/projects/${id}/scenes/${again.scenes[1]!.key}/found-footage`, found);
    const withFound = (await send<ScenesPage>("GET", `/projects/${id}/scenes`)).plan!.scenes[1]!;
    // The test download is the same file as the first scene's, so the library keeps that record.
    assert.deepEqual([withFound.source, withFound.template], ["stock", "clip"]);

    // A file from the owner's computer is sent as it is, and shown in the scene.
    const uploaded = await server.inject({
      method: "POST", url: `${API}/projects/${id}/scenes/${again.scenes[1]!.key}/upload?name=harbour.mp4`,
      payload: readFileSync(clipFile), headers: { host: "localhost:4310", "content-type": "video/mp4" },
    });
    assert.equal(uploaded.statusCode, 200, uploaded.body);
    // Any animation can be laid over footage as a card; the model picks one when none is named.
    const key = again.scenes[1]!.key;
    await send("POST", `/projects/${id}/scenes/${key}/overlay`, { kind: "template:clipping" });
    let card = (await send<ScenesPage>("GET", `/projects/${id}/scenes`)).plan!.scenes[1]!;
    assert.deepEqual([card.overlay!.template, card.overlay!.text], ["inset", "анімація — clipping"]);
    await send("POST", `/projects/${id}/scenes/${key}/overlay`, { kind: "template:auto" });
    card = (await send<ScenesPage>("GET", `/projects/${id}/scenes`)).plan!.scenes[1]!;
    assert.equal(card.overlay!.template, "inset");
    await send("POST", `/projects/${id}/scenes/${key}/overlay`, { kind: "template:portrait" }, 400);
    const refused = await server.inject({ method: "POST", url: `${API}/projects/${id}/scenes/${again.scenes[1]!.key}/upload`, payload: "x", headers: { host: "localhost:4310", "content-type": "text/plain" } });
    assert.notEqual(refused.statusCode, 200);

    const spoken = context.tts.calls;
    await send("POST", `/projects/${id}/produce`, { width: 320, height: 180, fps: 10 });
    await app.runProduction({ concurrency: 1 });
    const [rebuilt] = await send<ProductionInfo[]>("GET", "/production");
    assert.equal(rebuilt!.status, "succeeded", rebuilt!.failures.join("; "));
    assert.equal(context.tts.calls, spoken, "sentences that were already recorded are not recorded again");

    // The editor: every scene is there; one is changed, only it is rendered, and the video is
    // then rebuilt from the clips that were not touched.
    const editor = () => send<EditorInfo>("GET", `/projects/${id}/editor`);
    const cutOne = await editor();
    assert.equal(cutOne.status, "ok");
    assert.ok(cutOne.videoUrl && cutOne.scenes.length > 2);
    assert.ok(cutOne.scenes.every((s) => s.state === "ready" && s.clipUrl && s.narrationUrl !== undefined && s.edit === null), "nothing has changed yet");
    const target = cutOne.scenes[1]!.key;
    await send("POST", `/projects/${id}/editor/render`, {}, 400);
    await send("PUT", `/projects/${id}/scenes/${target}/visual`, {
      visual: { template: "kinetic", kicker: "Edited", lines: [{ text: "A line the owner wrote." }] },
    });
    const changed = await editor();
    assert.deepEqual(changed.scenes.filter((s) => s.edit).map((s) => [s.key, s.edit!.state]), [[target, "changed"]]);
    assert.equal(changed.videoUrl, cutOne.videoUrl, "the video file is untouched");
    assert.deepEqual(await send("POST", `/projects/${id}/editor/render`, {}), { queued: 1 });
    await send("POST", `/projects/${id}/editor/rebuild`, {}, 400);
    await app.runProduction({ concurrency: 1 });
    const edited = await editor();
    const draft = edited.scenes.find((s) => s.key === target)!;
    assert.equal(draft.edit!.state, "ready");
    assert.ok(draft.edit!.clipUrl && draft.edit!.clipUrl !== draft.clipUrl);
    assert.equal(edited.videoUrl, cutOne.videoUrl, "rendering a scene does not rebuild the video");
    // Pressing again when the change is already drawn says so, instead of doing nothing.
    const drawnAlready = await send<{ message: string }>("POST", `/projects/${id}/editor/render`, {}, 400);
    assert.match(drawnAlready.message, /already drawn/);
    const spokenBefore = context.tts.calls;
    await send("POST", `/projects/${id}/editor/rebuild`, {});
    await app.runProduction({ concurrency: 1 });
    const done = await editor();
    assert.ok(done.videoUrl && done.videoUrl !== cutOne.videoUrl, "a new video file");
    assert.ok(done.scenes.every((s) => s.edit === null && s.state === "ready"));
    assert.equal(done.scenes.find((s) => s.key === target)!.clipUrl, draft.edit!.clipUrl, "the clip rendered earlier is the one used");
    assert.equal(context.tts.calls, spokenBefore, "nothing is spoken again");

    // A clip no longer matching its template (as after a template changed) still shows the scene
    // as the video has it, is offered for drawing again, and becomes ready when drawn.
    const stale = done.scenes[2]!;
    const staleFile = decodeURIComponent(stale.clipUrl!.replace("/files/", ""));
    app.db.update(assets).set({ fileHash: "changed" }).where(eq(assets.relativePath, staleFile)).run();
    const outdated = (await editor()).scenes.find((s) => s.key === stale.key)!;
    assert.deepEqual([outdated.state, outdated.clipUrl], ["outdated", stale.clipUrl]);
    assert.deepEqual(await send("POST", `/projects/${id}/editor/render`, {}), { queued: 1 });
    await app.runProduction({ concurrency: 1 });
    assert.equal((await editor()).scenes.find((s) => s.key === stale.key)!.state, "ready");

    // Swapping a clip that an earlier plan also shows does not throw it away.
    await generate();
    const third = await accept("green");
    assert.deepEqual([reviewOf(second), reviewOf(third)], ["approved", "approved"]);

    // Another documentary is offered the approved clips too.
    const other = await send<{ id: string }>("POST", "/projects", { topic: "More canals", minutes: 3, chapters: 3, voice: "bm_george" });
    await run();
    await send("POST", `/projects/${other.id}/script/approve`, { version: 1, acknowledged: true });
    await send("POST", `/projects/${other.id}/scenes/plan`, {});
    await run();
    const theirs = (await send<ScenesPage>("GET", `/projects/${other.id}/scenes`)).plan!;
    assert.equal(theirs.scenes[0]!.source, "ai", theirs.error ?? "");
  } finally {
    await server.close();
    destroy(context);
  }
});
