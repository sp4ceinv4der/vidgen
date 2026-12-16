// Scenes, generated clips, production, files and the keys and limits they need.
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { media, renders } from "../db/schema.ts";
import { getAnimation, reviewAnimation } from "../library/animations.ts";
import { libraryRelativePath, projectRelativePath, toAbsolute } from "../paths.ts";
import { listMedia, mediaReference } from "../media/library.ts";
import { rewriteCards } from "../planning/cards.ts";
import { ideasSchema, publishingIdeas } from "../planning/ideas.ts";
import { editorState, rebuildVideo, renderChanged } from "../planning/editor.ts";
import { PARTS, packageSchema, packagesSchema, revisePackage, writePackages } from "../planning/packages.ts";
import { approveThumbnailArt, estimateArt, generateThumbnailArt, listThumbnailArt, rejectThumbnailArt } from "../planning/thumbnail-art.ts";
import {
  kitDescription,
  listThumbnails,
  saveThumbnail,
  suggestThumbnails,
  thumbnailPictures,
  thumbnailSchema,
  thumbnailCredits,
  usesGeneratedArt,
} from "../planning/publishing.ts";
import type { Finding } from "../production/quality.ts";
import { documentaryCost } from "../planning/cost.ts";
import { DELIVERIES, voiceFor } from "../planning/delivery.ts";
import { askAgain, clipState, estimateClips, ownClips, replaceWithClip, reviewSceneClip, sendClips, setClipPrompt, useOwnClip } from "../planning/clips.ts";
import {
  chooseCandidate,
  DEFAULT_VOICE,
  latestPlan,
  PLAN_TYPES,
  planEstimate,
  retryPlan,
  searchScene,
  useFoundFootage,
  useUploadedFile,
  setVisual,
  startPlan,
  type PlanningDeps,
} from "../planning/engine.ts";
import type { SceneData } from "../planning/model.ts";
import { preparation, produce } from "../planning/produce.ts";
import { getVideoSettings, setVideoSettings } from "../pricing/budget.ts";
import { activeRenders } from "../production/resources.ts";
import { PRODUCTION_JOB, productionStatus, startProduction, type OutputSettings } from "../production/pipeline.ts";
import type { Script } from "../production/script.ts";
import { imagesIn, type Visual } from "../render/templates.ts";
import { latestRun } from "../scriptwriting/engine.ts";
import { chaptersOf } from "../scriptwriting/factcheck.ts";
import type { ScriptParams } from "../scriptwriting/model.ts";
import { versionsOf } from "../scriptwriting/editing.ts";
import { priceOrNull } from "../services/llm.ts";
import { narrate, SENTENCE_GAP_SECONDS } from "../tts/narration.ts";
import { getProject, listProjects } from "../services/projects.ts";
import { addOverlay, fillGap, INSET_TEMPLATES, moveOverlay, OVERLAY_KINDS, removeOverlay, suggestOverlays } from "../planning/overlays.ts";
import { buildPage } from "../render/page.ts";
import { findScene } from "../planning/engine.ts";
import {
  API,
  type KeyInfo,
  type EditorInfo,
  type OwnClip,
  type PackagingInfo,
  type ProductionInfo,
  type ProjectFiles,
  type SceneInfo,
  type ScenesPage,
} from "./contract.ts";

const KEYS = [
  { id: "xai", name: "xAI (Grok video and voices)", use: "Generated clips and Grok narration, paid", variable: "XAI_API_KEY" },
  { id: "pexels", name: "Pexels", use: "Stock footage. Pexels has paused new keys, so only a key you already have will work", variable: "PEXELS_API_KEY" },
  { id: "pixabay", name: "Pixabay", use: "Stock footage, free key from pixabay.com/api/docs", variable: "PIXABAY_API_KEY" },
];

const SAMPLE = ["In April 1815, a mountain in Indonesia tore itself apart.", "A year later, summer never came."];
// The same lines as each delivery would mark them, so the difference can be heard.
const TAGGED = {
  calm: SAMPLE,
  documentary: ["In April 1815, a mountain in Indonesia <emphasis>tore itself apart</emphasis>.", "A year later, [pause] summer never came."],
  dramatic: [
    "In April 1815, [pause] a mountain in Indonesia <emphasis>tore itself apart</emphasis>. [long-pause]",
    "<slow><soft>A year later, [long-pause] summer never came.</soft></slow>",
  ],
};
const deliveryQuery = z.object({ delivery: z.enum(DELIVERIES).default("documentary") });

const idParams = z.object({ id: z.string() });
const sceneParams = z.object({ id: z.string(), key: z.string() });
const outputBody = z.object({
  width: z.number().int().default(1920),
  height: z.number().int().default(1080),
  fps: z.number().int().default(30),
  music: z.string().optional(),
});

const fileUrl = (relativePath: string) => `/files/${relativePath}`;

const MARKS = { highlight: "жовте виділення", ring: "червоне коло", arrow: "стрілка", pulse: "пульсуюча мітка" } as const;
function overlayText(overlay: NonNullable<SceneData["overlay"]>): string {
  if (overlay.template === "inset") return `анімація — ${String((overlay.visual as { template?: string }).template)}`;
  if (overlay.template === "stat") return `${overlay.figure}: ${overlay.caption}`;
  if (overlay.template === "callout") return overlay.title;
  if (overlay.template === "logo") return overlay.name ? `картинка — ${overlay.name}` : "власна картинка";
  const kind = overlay.template === "trace" ? "оранжевий контур" : MARKS[overlay.style];
  return overlay.title ? `${kind} — ${overlay.title}` : kind;
}

export function studioRoutes(server: FastifyInstance, planning: PlanningDeps): void {
  const { llm, production, generation } = planning;
  const { db } = llm;
  const { queue, dataDir } = production;
  const project = (params: unknown) => getProject(db, idParams.parse(params).id);
  const at = (params: unknown) => {
    const { id, key } = sceneParams.parse(params);
    return [planning, getProject(db, id).id, key] as const;
  };

  /** What was asked for when the documentary was started. */
  const asked = (projectId: string) => latestRun({ queue, llm, search: [] }, projectId)?.params as ScriptParams | undefined;
  const chosenVoice = (projectId: string) =>
    voiceFor(asked(projectId)?.voice ?? DEFAULT_VOICE.id, asked(projectId)?.delivery);

  // A short sample of a narrator voice, spoken once and then kept.
  server.get(`${API}/voices/:id/sample`, async (request, reply) => {
    const id = z.string().regex(/^(?:[a-z]{2}_|grok:)[a-z]+$/).parse(idParams.parse(request.params).id);
    const voice = voiceFor(id, deliveryQuery.parse(request.query).delivery);
    const spoken = voice.delivery && TAGGED[voice.delivery];
    const key = createHash("sha256")
      .update(JSON.stringify([production.tts.id, voice, spoken ?? SAMPLE, SENTENCE_GAP_SECONDS]))
      .digest("hex");
    const file = toAbsolute(dataDir, libraryRelativePath("voice-samples", `${key}.wav`));
    if (!existsSync(file)) {
      mkdirSync(path.dirname(file), { recursive: true });
      const partial = `${file}.${process.hrtime.bigint()}.part`;
      await narrate(production.tts, SAMPLE, voice, partial, undefined, spoken);
      renameSync(partial, file);
    }
    return reply.type("audio/wav").send(readFileSync(file));
  });

  // Scenes

  function latestRender(projectId: string) {
    return db
      .select()
      .from(renders)
      .where(eq(renders.projectId, projectId))
      .all()
      .sort((a, b) => b.createdAt - a.createdAt)[0];
  }

  /**
   * The clip each scene had in the latest video. Scenes are numbered afresh by every plan, so a
   * video made before this plan shows other scenes under the same numbers.
   */
  function renderedScenes(projectId: string, plannedAt: number): Map<string, SceneInfo["rendered"]> {
    const latest = latestRender(projectId);
    const render = latest && latest.createdAt >= plannedAt ? latest : undefined;
    const config = render?.config as { timeline: { scenes: { id: string }[] }; animations: string[]; clips: string[] } | undefined;
    return new Map(
      config?.timeline.scenes.map((scene, i) => [
        scene.id,
        {
          url: fileUrl(config.clips[i]!),
          animationId: config.animations[i]!,
          review: getAnimation(db, config.animations[i]!).instance.reviewStatus,
        },
      ]),
    );
  }

  function mediaOf(data: SceneData): SceneInfo["media"] {
    const reference = data.visual.template === "clip" ? data.visual.source : imagesIn(data.visual)[0];
    if (!reference?.startsWith("media/")) return null;
    const item = db.select().from(media).where(eq(media.relativePath, `library/${reference}`)).get();
    return item && item.kind !== "audio" ? { kind: item.kind, url: fileUrl(item.relativePath), credit: item.credit, pageUrl: item.sourceUrl } : null;
  }

  function clipOf(data: SceneData): SceneInfo["clip"] {
    if (!data.ai) return null;
    const state = data.ai.generationId ? clipState(planning, data.ai.generationId) : undefined;
    const replacement = Boolean(data.ai.replace);
    const base = { prompt: data.ai.prompt, replacement, image: data.ai.image ? fileUrl(data.ai.image) : null, url: null, error: null, costMicros: null };
    if (!state) return { ...base, status: "suggested" };
    const { generation: g, file, status, error } = state;
    return {
      ...base,
      status,
      url: file ? fileUrl(file) : null,
      error,
      costMicros: g.actualMicros ?? (g.reservedMicros || g.estimatedMicros),
    };
  }

  server.get(`${API}/projects/:id/scenes`, async (request): Promise<ScenesPage> => {
    const { id, title, topic } = project(request.params);
    const version = versionsOf(db, id)[0];
    const plan = latestPlan(planning, id);
    const rendered = renderedScenes(id, plan?.createdAt ?? 0);
    const chapters = version ? chaptersOf(planning, version.id).length : 0;
    const music = listMedia(db)
      .filter((m) => m.kind === "audio")
      .map((m) => ({ source: mediaReference(m), title: m.description }));
    const status = plan?.job.status;
    const planned = plan?.scenes.filter((s) => s.data.searched).length ?? 0;
    return {
      project: { id, title, topic },
      cost: documentaryCost(planning, id),
      blocked: !version ? "Write a script first." : version.status !== "approved" ? "Approve the latest script version first." : null,
      planCostMicros: priceOrNull(() => planEstimate(llm, chapters, version?.wordCount ?? 0)),
      music,
      voice: plan?.voice ?? chosenVoice(id),
      libraries: planning.stock.filter((p) => p.ready() || !p.keysPaused).map((p) => ({ name: p.name, ready: p.ready() })),
      videoProviders: generation.registry.list().filter((p) => !p.simulated).map((p) => p.id),
      plan: plan
        ? {
            status: status === "succeeded" ? "done" : status === "failed" || status === "cancelled" ? status : "working",
            stage:
              plan.chaptersPlanned < chaptersOf(planning, plan.versionId).length
                ? `Planning chapter ${plan.chaptersPlanned + 1}`
                : `Finding footage (${planned} of ${plan.scenes.length} scenes ready)`,
            error: plan.job.lastError,
            stale: plan.versionId !== version?.id,
            scenes: plan.scenes.map(({ key, data }) => ({
              key,
              chapter: data.chapter,
              title: data.title,
              sentences: data.sentences,
              source: data.source,
              template: data.visual.template,
              visual: data.visual as unknown as Record<string, unknown>,
              seconds: data.seconds ?? null,
              searched: data.searched,
              note: data.note ?? null,
              media: mediaOf(data),
              rendered: rendered.get(key) ?? null,
              candidates: data.candidates.map((c, index) => ({
                index,
                kind: c.kind,
                title: c.title,
                library: c.provider,
                previewUrl: c.previewUrl,
                pageUrl: c.pageUrl,
                durationSeconds: c.durationSeconds ?? null,
                score: c.score,
                credit: c.credit,
              })),
              overlay: data.overlay
                ? { template: data.overlay.template, text: overlayText(data.overlay) }
                : null,
              query: (data.footage?.queries[0] ?? data.title).slice(0, 100),
              clip: clipOf(data),
            })),
          }
        : null,
    };
  });

  server.post(`${API}/projects/:id/scenes/plan`, async (request) => {
    const { id } = project(request.params);
    const body = z.object({ voice: z.string().min(1).optional(), delivery: z.enum(DELIVERIES).optional() }).parse(request.body ?? {});
    const chosen = chosenVoice(id);
    startPlan(planning, id, voiceFor(body.voice ?? chosen.id, body.delivery ?? chosen.delivery));
    return { id };
  });
  server.post(`${API}/projects/:id/scenes/retry`, async (request) => {
    const { id } = project(request.params);
    retryPlan(planning, id);
    return { id };
  });
  server.post(`${API}/projects/:id/scenes/cancel`, async (request) => {
    const { id } = project(request.params);
    const plan = latestPlan(planning, id);
    if (!plan || !PLAN_TYPES.includes(plan.job.type) || !queue.cancel(plan.jobId)) throw new Error("No scenes are being planned");
    return { id };
  });

  server.post(`${API}/projects/:id/scenes/cards`, async (request) => ({
    rewritten: await rewriteCards(planning, project(request.params).id),
  }));

  server.post(`${API}/projects/:id/scenes/overlays`, async (request) => ({
    made: await suggestOverlays(planning, project(request.params).id),
  }));

  server.post(`${API}/projects/:id/scenes/:key/choose`, async (request) => {
    await chooseCandidate(...at(request.params), z.object({ index: z.number().int() }).parse(request.body).index);
    await fillGap(...at(request.params));
    return {};
  });
  server.post(`${API}/projects/:id/scenes/:key/search`, async (request) => {
    const body = z
      .object({ query: z.string().trim().min(2).max(100), kind: z.enum(["video", "image"]).default("video") })
      .parse(request.body);
    await searchScene(...at(request.params), body.query, body.kind);
    return {};
  });
  // A file from the owner's computer, sent as it is (not wrapped in JSON, so large videos work).
  server.addContentTypeParser(["video/mp4", "video/quicktime", "video/webm", "image/jpeg", "image/png"], (_request, payload, done) => done(null, payload));
  server.post(`${API}/projects/:id/scenes/:key/upload`, { bodyLimit: 2 * 1024 * 1024 * 1024 }, async (request) => {
    const { name } = z.object({ name: z.string().max(200).default("upload") }).parse(request.query);
    const extension = { "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "image/jpeg": "jpg", "image/png": "png" }[String(request.headers["content-type"]).split(";")[0]!];
    if (!extension) throw new Error("Upload an mp4, mov, webm, jpg or png file.");
    const folder = await mkdtemp(path.join(os.tmpdir(), "documentary-upload-"));
    try {
      const file = path.join(folder, `upload.${extension}`);
      await pipeline(request.body as NodeJS.ReadableStream, createWriteStream(file));
      const target = at(request.params);
      await useUploadedFile(...target, file, name);
      await fillGap(...target);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
    return {};
  });
  // Footage the owner found online: downloaded with its licence and credit, then shown in the scene.
  server.post(`${API}/projects/:id/scenes/:key/found-footage`, async (request) => {
    const body = z
      .object({
        fileUrl: z.url({ protocol: /^https$/ }),
        pageUrl: z.url().optional(),
        licence: z.enum(["public-domain", "cc0", "cc-by", "pexels", "pixabay", "nasa", "no-known-restrictions"]),
        credit: z.string().trim().max(200).optional(),
        description: z.string().trim().max(300).optional(),
      })
      .parse(request.body);
    // What is left out is filled in from the link: the site names the credit, the file names the footage.
    const host = new URL(body.fileUrl).hostname.replace(/^www\./, "");
    const file = decodeURIComponent(new URL(body.fileUrl).pathname.split("/").pop() ?? "").replace(/\.[^.]+$/, "");
    const target = at(request.params);
    await useFoundFootage(...target, {
      ...body,
      pageUrl: body.pageUrl || body.fileUrl,
      credit: body.credit || `Footage: ${host}`,
      description: body.description || file || host,
    });
    await fillGap(...target);
    return {};
  });
  server.put(`${API}/projects/:id/scenes/:key/visual`, async (request) => {
    setVisual(...at(request.params), z.object({ visual: z.unknown().optional() }).parse(request.body).visual);
    return {};
  });
  server.put(`${API}/projects/:id/scenes/:key/prompt`, async (request) => {
    setClipPrompt(...at(request.params), z.object({ prompt: z.string().max(2000) }).parse(request.body).prompt);
    return {};
  });
  server.post(`${API}/projects/:id/scenes/:key/clip`, async (request) => {
    const { verdict } = z.object({ verdict: z.enum(["approved", "rejected"]) }).parse(request.body);
    await reviewSceneClip(...at(request.params), verdict);
    return {};
  });

  server.get(`${API}/projects/:id/clips`, async (request): Promise<OwnClip[]> =>
    ownClips(planning, project(request.params).id).map(({ file, ...clip }) => ({ ...clip, url: fileUrl(file) })),
  );
  server.post(`${API}/projects/:id/scenes/:key/reuse`, async (request) => {
    await useOwnClip(...at(request.params), z.object({ generationId: z.string().min(1) }).parse(request.body).generationId);
    return {};
  });

  // Writes a new prompt. The owner may say what it should do and give an example picture, which
  // the video starts from; both are optional.
  server.post(`${API}/projects/:id/scenes/:key/replace`, { bodyLimit: 16 * 1024 * 1024 }, async (request) => {
    const wishes = z
      .object({
        instructions: z.string().max(1500).optional(),
        image: z.union([z.literal("remove"), z.object({ mediaType: z.enum(["image/jpeg", "image/png", "image/webp"]), data: z.string().min(1) })]).optional(),
      })
      .parse(request.body ?? {});
    const [planning, id, key] = at(request.params);
    await replaceWithClip(planning, id, key, wishes);
    return {};
  });

  // The system chooses the animation; the owner can ask again or remove it.
  server.post(`${API}/projects/:id/scenes/:key/overlay`, { bodyLimit: 20 * 1024 * 1024 }, async (request) => {
    const choice = z
      .object({ picture: z.object({ data: z.string().min(1), name: z.string().max(40).optional() }).optional(), kind: z.union([z.enum(OVERLAY_KINDS), z.custom<`template:${string}`>((v) => typeof v === "string" && v.startsWith("template:") && (v === "template:auto" || (INSET_TEMPLATES as readonly string[]).includes(v.slice(9))))]).optional(), corner: z.enum(["top-left", "top-right", "bottom-left", "bottom-right"]).optional() })
      .parse(request.body ?? {});
    const [planning, id, key] = at(request.params);
    await addOverlay(planning, id, key, choice);
    return {};
  });
  server.put(`${API}/projects/:id/scenes/:key/overlay`, async (request) => {
    const { corner } = z.object({ corner: z.enum(["top-left", "top-right", "bottom-left", "bottom-right"]) }).parse(request.body);
    moveOverlay(...at(request.params), corner);
    return {};
  });
  // The animation alone on a transparent page, driven by the video the browser plays under it.
  // Sentence times are spread over the scene by length; production uses the measured narration.
  server.get(`${API}/projects/:id/scenes/:key/overlay-preview`, async (request, reply) => {
    const { scene } = findScene(...at(request.params));
    const overlay = scene.data.overlay;
    if (!overlay) return reply.code(404).send({ message: "This scene has no animation" });
    const seconds = scene.data.seconds ?? 8;
    const total = scene.data.sentences.reduce((sum, sentence) => sum + sentence.length, 0) || 1;
    let at0 = 0;
    const cues: Record<number, number> = {};
    scene.data.sentences.forEach((sentence, index) => {
      cues[index] = (at0 / total) * seconds;
      at0 += sentence.length;
    });
    const html = buildPage({ visual: overlay as unknown as Visual, cues, frames: Math.round(seconds * 30), fps: 30, width: 1920, height: 1080 }, dataDir)
      .replace("</head>", `<style>${overlay.template === "inset" ? "html,body" : "html,body,#stage"}{background:transparent!important}</style></head>`)
      .replace("</body>", '<script>var built=document.fonts.ready.then(()=>window.ready());addEventListener("message",e=>{if(e.data&&typeof e.data.t==="number")built.then(()=>window.seek(e.data.t))})</script></body>');
    return reply.type("text/html").send(html);
  });
  server.delete(`${API}/projects/:id/scenes/:key/overlay`, async (request) => {
    removeOverlay(...at(request.params));
    return {};
  });

  server.post(`${API}/projects/:id/scenes/:key/ask`, async (request) => {
    askAgain(...at(request.params));
    return {};
  });

  // The provider is named by the person sending, never chosen here.
  const providerBody = z.object({ provider: z.string().min(1) });
  server.post(`${API}/projects/:id/clips/estimate`, async (request) =>
    estimateClips(planning, project(request.params).id, providerBody.parse(request.body).provider),
  );
  server.post(`${API}/projects/:id/clips/send`, async (request) => {
    const body = providerBody.extend({ keys: z.array(z.string()).min(1) }).parse(request.body);
    return { sent: await sendClips(planning, project(request.params).id, body.provider, body.keys) };
  });

  server.post(`${API}/animations/:id/review`, async (request) => {
    const body = z.object({ status: z.enum(["approved", "rejected", "needs_review"]) }).parse(request.body);
    reviewAnimation(db, idParams.parse(request.params).id, body.status);
    return {};
  });

  // Production

  const productionJobsOf = () => queue.list().filter((j) => j.type === PRODUCTION_JOB);
  type Payload = { projectId: string; script: Script; output: OutputSettings };

  const ideasFile = (projectId: string) =>
    toAbsolute(dataDir, projectRelativePath(projectId, "reports", "publishing-ideas.json"));
  const savedIdeas = (projectId: string) =>
    existsSync(ideasFile(projectId)) ? ideasSchema.parse(JSON.parse(readFileSync(ideasFile(projectId), "utf8"))) : null;

  server.post(`${API}/projects/:id/publishing-ideas`, async (request) => {
    const { id } = project(request.params);
    const job = productionJobsOf().filter((j) => (j.payload as Payload).projectId === id).at(-1);
    if (!job) throw new Error("Produce the video first");
    const ideas = await publishingIdeas(llm, id, (job.payload as Payload).script);
    writeFileSync(ideasFile(id), JSON.stringify(ideas, null, 2));
    return ideas;
  });

  /** The script of the latest production, which is what the finished video holds. */
  function producedScript(projectId: string): Script {
    const job = productionJobsOf().filter((j) => (j.payload as Payload).projectId === projectId).at(-1);
    if (!job) throw new Error("Produce the video first");
    return (job.payload as Payload).script;
  }

  const packagesFile = (projectId: string) =>
    toAbsolute(dataDir, projectRelativePath(projectId, "reports", "packages.json"));
  const savedPackages = (projectId: string) =>
    existsSync(packagesFile(projectId)) ? packagesSchema.parse(JSON.parse(readFileSync(packagesFile(projectId), "utf8"))).packages : [];
  const xaiKey = () => llm.credentials.get("xai", "XAI_API_KEY");
  const artDeps = () => ({ db, dataDir, prices: llm.prices, apiKey: xaiKey });

  server.get(`${API}/projects/:id/packaging`, async (request): Promise<PackagingInfo> => {
    const { id } = project(request.params);
    return {
      produced: productionJobsOf().some((j) => (j.payload as Payload).projectId === id),
      packages: savedPackages(id),
      art: listThumbnailArt(dataDir, id).map((c) => ({ name: c.name, slot: c.slot, url: fileUrl(c.relativePath) })),
      pictureMicros: estimateArt(llm.prices, 1) ?? null,
      xaiReady: Boolean(xaiKey()),
    };
  });

  server.post(`${API}/projects/:id/packages`, async (request) => {
    const { id } = project(request.params);
    const packages = await writePackages(llm, id, producedScript(id), savedPackages(id));
    savePackages(id, packages);
    return {};
  });

  const savePackages = (projectId: string, packages: unknown[]) => {
    mkdirSync(path.dirname(packagesFile(projectId)), { recursive: true });
    writeFileSync(packagesFile(projectId), JSON.stringify({ packages }, null, 2));
  };
  const slotParams = z.object({ id: z.string(), slot: z.coerce.number().int().min(1).max(9) });
  const packageAt = (params: unknown) => {
    const { id, slot } = slotParams.parse(params);
    const packages = savedPackages(id);
    const current = packages[slot - 1];
    if (!current) throw new Error("There is no such combination");
    return { id: project({ id }).id, slot, packages, current };
  };

  // The owner's own edits to a combination.
  server.post(`${API}/projects/:id/packages/:slot`, async (request) => {
    const { id, slot, packages, current } = packageAt(request.params);
    const changes = packageSchema.partial().parse(request.body);
    const next = { ...current, ...changes };
    const words = next.words.trim().split(/\s+/).filter(Boolean).length;
    if (!next.title.trim() || next.title.length > 100) throw new Error("Write a title of up to 100 characters");
    if (words < 2 || words > 5 || next.words.length > 40) throw new Error("Thumbnail words must be 2 to 5 words");
    if (next.subject.trim().length < 3) throw new Error("Describe the picture");
    packages[slot - 1] = { ...next, title: next.title.trim(), words: next.words.trim() };
    savePackages(id, packages);
    return {};
  });

  server.post(`${API}/projects/:id/packages/:slot/revise`, async (request) => {
    const { id, slot, packages, current } = packageAt(request.params);
    const body = z.object({ instruction: z.string().trim().min(3).max(500), part: z.enum(PARTS) }).parse(request.body);
    packages[slot - 1] = await revisePackage(llm, id, producedScript(id), current, body.instruction, body.part);
    savePackages(id, packages);
    return {};
  });

  // Paid: the interface asks the owner to confirm the cost before calling this.
  server.post(`${API}/projects/:id/thumbnail-art`, async (request) => {
    const { id } = project(request.params);
    const body = z
      .object({ subject: z.string().trim().min(3).max(1200), count: z.number().int().min(1).max(4).default(1), slot: z.number().int().min(0).max(9).default(0) })
      .parse(request.body);
    await generateThumbnailArt(artDeps(), id, body.subject, body.count, body.slot);
    return {};
  });
  // Approving a picture adds it to the library and redraws the thumbnail of its combination on it.
  server.post(`${API}/projects/:id/thumbnail-art/approve`, async (request) => {
    const { id } = project(request.params);
    const body = z.object({ name: z.string() }).parse(request.body);
    const slot = listThumbnailArt(dataDir, id).find((c) => c.name === body.name)?.slot ?? 0;
    const pack = savedPackages(id)[slot - 1];
    const item = await approveThumbnailArt(artDeps(), id, body.name, pack?.subject ?? "");
    const source = mediaReference(item);
    if (pack) {
      const drawn = listThumbnails({ db, dataDir }, id).find((x) => x.slot === slot)?.settings;
      await saveThumbnail(
        { db, dataDir },
        id,
        producedScript(id),
        thumbnailSchema.parse({
          slot,
          source,
          words: drawn?.words ?? pack.words,
          layout: drawn?.layout ?? (pack.number ? "number" : "words"),
          number: drawn?.number ?? pack.number,
          ...(drawn && { focus: drawn.focus }),
        }),
      );
    }
    return { source, slot };
  });
  server.post(`${API}/projects/:id/thumbnail-art/reject`, async (request) => {
    const { id } = project(request.params);
    await rejectThumbnailArt(dataDir, id, z.object({ name: z.string() }).parse(request.body).name);
    return {};
  });

  server.post(`${API}/projects/:id/thumbnail`, async (request) => {
    const { id } = project(request.params);
    await saveThumbnail({ db, dataDir }, id, producedScript(id), thumbnailSchema.parse(request.body));
    return {};
  });
  server.post(`${API}/projects/:id/thumbnails`, async (request) => {
    const { id } = project(request.params);
    await suggestThumbnails({ db, dataDir }, id, producedScript(id), savedIdeas(id));
    return {};
  });

  // Working out every scene's state takes seconds of the server's one thread, and the pages ask every few
  // seconds. While a render runs, that starves it, so the heavy part is reused for a while.
  let productionCache: { at: number; infos: ProductionInfo[]; scenes: Map<string, Set<string>> } | undefined;
  // Anything the owner changes shows at once.
  server.addHook("onResponse", async (request) => {
    if (request.method !== "GET") productionCache = undefined;
  });
  server.get(`${API}/production`, async (): Promise<ProductionInfo[]> => {
    if (!productionCache || Date.now() - productionCache.at > 15_000) {
      const scenes = new Map<string, Set<string>>();
      productionCache = { at: Date.now(), infos: productionInfos(scenes), scenes };
    }
    const { infos, scenes } = productionCache;
    return infos.map((info) => ({ ...info, active: liveRenders(info.projectId, scenes.get(info.projectId)) }));
  });

  function liveRenders(projectId: string, sceneIds: Set<string> | undefined): ProductionInfo["active"] {
    return activeRenders()
      .filter((r) => r.sceneId.startsWith(`${projectId}/`) && sceneIds?.has(r.sceneId.slice(projectId.length + 1)))
      .map((r) => {
        const fraction = Math.min(0.99, r.bytes / r.expectedBytes);
        const elapsed = (Date.now() - r.startedAt) / 1000;
        return {
          sceneId: r.sceneId.slice(projectId.length + 1), frames: r.frames, startedAt: r.startedAt, grewAt: r.grewAt, fraction,
          remainingSeconds: fraction > 0.03 ? Math.round((elapsed / fraction) * (1 - fraction)) : null,
        };
      });
  }

  function productionInfos(sceneIdsByProject: Map<string, Set<string>>): ProductionInfo[] {
    // The latest production of each documentary.
    const latest = new Map(productionJobsOf().map((j) => [(j.payload as Payload).projectId, j]));
    const titles = new Map(listProjects(db).map((p) => [p.id, p.title]));
    return [...latest.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((job) => {
        const { projectId, script, output } = job.payload as Payload;
        sceneIdsByProject.set(projectId, new Set(script.scenes.map((x) => x.id)));
        let status: ReturnType<typeof productionStatus>;
        const failures: string[] = [];
        try {
          status = productionStatus(production, script, output);
        } catch (error) {
          failures.push((error as Error).message);
        }
        if (job.status === "failed" && job.lastError) failures.push(job.lastError);
        failures.push(...(status?.failed.map((f) => `${f.type} ${(f.payload as { sceneId?: string }).sceneId ?? ""}: ${f.lastError}`) ?? []));
        const log = toAbsolute(dataDir, projectRelativePath(projectId, "reports", "production.log"));
        const video = status?.video;
        const render = video ? db.select().from(renders).where(eq(renders.relativePath, video)).get() : undefined;
        const description = video?.replace(/\.mp4$/, ".txt");
        const ideas = savedIdeas(projectId);
        return {
          projectId,
          cost: documentaryCost(planning, projectId),
          title: titles.get(projectId) ?? script.title,
          jobId: job.id,
          status: job.status,
          ...output,
          total: script.scenes.length,
          narrated: status?.narrated ?? 0,
          rendered: status?.rendered ?? 0,
          segments: status?.video ? script.scenes.length : (status?.segments ?? 0),
          scenes: status?.perScene ?? [],
          // Scene names repeat between documentaries (c3-s14 is in all of them), so a render is tagged with its project.
          active: [],
          videoUrl: video ? fileUrl(video) : null,
          descriptionUrl: description && existsSync(toAbsolute(dataDir, description)) ? fileUrl(description) : null,
          quality: (render?.config as { quality?: Finding[] } | undefined)?.quality ?? [],
          ideas,
          kitDescription:
            ideas && description && existsSync(toAbsolute(dataDir, description))
              ? kitDescription(ideas, readFileSync(toAbsolute(dataDir, description), "utf8"), usesGeneratedArt({ db, dataDir }, projectId), thumbnailCredits({ db, dataDir }, projectId, producedScript(projectId)))
              : null,
          thumbnails: listThumbnails({ db, dataDir }, projectId).map((x) => ({
            slot: x.slot,
            url: `${fileUrl(x.relativePath)}?v=${x.modifiedAt}`,
            settings: x.settings,
          })),
          pictures: thumbnailPictures(db, script).map(({ source, title }) => ({ source, title })),
          failures: [...new Set(failures)],
          log: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").slice(-40) : [],
          updatedAt: job.updatedAt,
        };
      });
  }

  // The video editor.
  server.get(`${API}/projects/:id/editor`, async (request): Promise<EditorInfo> => {
    const state = editorState(planning, project(request.params).id);
    const url = (file: string | null) => (file ? fileUrl(file) : null);
    return {
      status: state.status,
      error: state.error,
      planError: state.planError,
      building: state.building,
      output: state.output,
      videoUrl: url(state.videoFile),
      transitionSeconds: state.transitionSeconds,
      scenes: state.scenes.map(({ narrationFile, clipFile, edit, ...scene }) => ({
        ...scene,
        narrationUrl: url(narrationFile),
        clipUrl: url(clipFile),
        edit: edit && { state: edit.state, clipUrl: url(edit.clipFile), error: edit.error },
      })),
    };
  });
  server.post(`${API}/projects/:id/editor/render`, async (request) => {
    const body = z.object({ keys: z.array(z.string()).optional() }).parse(request.body ?? {});
    return { queued: await renderChanged(planning, project(request.params).id, body.keys) };
  });
  server.post(`${API}/projects/:id/editor/rebuild`, async (request) => {
    const job = await rebuildVideo(planning, project(request.params).id);
    return { jobId: job.id };
  });

  server.get(`${API}/projects/:id/produce-progress`, async (request) => preparation(project(request.params).id) ?? null);
  server.post(`${API}/projects/:id/produce`, async (request) => {
    const { music, ...output } = outputBody.parse(request.body ?? {});
    const job = await produce(planning, project(request.params).id, output, music);
    return { jobId: job.id };
  });
  server.post(`${API}/production/:id/cancel`, async (request) => {
    if (!queue.cancel(idParams.parse(request.params).id)) throw new Error("That production is not running");
    return {};
  });
  server.post(`${API}/production/:id/resume`, async (request) => {
    const job = queue.get(idParams.parse(request.params).id);
    if (!job || job.type !== PRODUCTION_JOB) throw new Error("Unknown production");
    const { script, output } = job.payload as Payload;
    return { jobId: startProduction(production, script, output).id };
  });

  // Files

  server.get(`${API}/files`, async (): Promise<ProjectFiles[]> =>
    listProjects(db)
      .reverse()
      .map(({ id, title }) => {
        const list = (folder: string, keep: RegExp) => {
          const relative = projectRelativePath(id, folder);
          const absolute = toAbsolute(dataDir, relative);
          if (!existsSync(absolute)) return [];
          return readdirSync(absolute)
            .filter((name) => keep.test(name))
            .map((name) => {
              const info = statSync(toAbsolute(dataDir, `${relative}/${name}`));
              return { name, url: fileUrl(`${relative}/${name}`), bytes: info.size, modifiedAt: info.mtimeMs };
            })
            .sort((a, b) => b.modifiedAt - a.modifiedAt);
        };
        return {
          projectId: id,
          title,
          folder: toAbsolute(dataDir, projectRelativePath(id)),
          groups: [
            { name: "Videos, thumbnail, subtitles and descriptions", files: list("renders", /\.(mp4|srt|txt|jpg)$/) },
            { name: "Generated clips", files: list("assets", /\.mp4$/) },
            { name: "Narration", files: list("audio", /\.wav$/) },
            { name: "Reports", files: list("reports", /\.(json|log)$/) },
          ].filter((g) => g.files.length),
        };
      })
      .filter((p) => p.groups.length),
  );

  // Keys and limits

  const keys = (): KeyInfo[] =>
    KEYS.map(({ id, name, use, variable }) => ({ id, name, use, source: llm.credentials.source(id, variable) }));
  const key = (params: unknown) => {
    const { id } = idParams.parse(params);
    if (!KEYS.some((k) => k.id === id)) throw new Error("Unknown service");
    return id;
  };
  server.get(`${API}/settings/keys`, async () => keys());
  server.put(`${API}/settings/keys/:id`, async (request) => {
    const body = z.object({ apiKey: z.string().trim().regex(/^\S{8,400}$/, "That does not look like an API key") }).parse(request.body);
    llm.credentials.set(key(request.params), body.apiKey);
    return keys();
  });
  server.delete(`${API}/settings/keys/:id`, async (request) => {
    llm.credentials.remove(key(request.params));
    return keys();
  });

  server.get(`${API}/settings/video`, async () => getVideoSettings(db));
  server.put(`${API}/settings/video`, async (request) =>
    setVideoSettings(
      db,
      z.object({ maxUsdPerProject: z.number().nonnegative(), maxApprovedClipsPerProject: z.number().int().nonnegative() }).parse(request.body),
    ),
  );
}
