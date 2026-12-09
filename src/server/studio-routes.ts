// Scenes, generated clips, production, files and the keys and limits they need.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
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
import {
  kitDescription,
  listThumbnails,
  saveThumbnail,
  suggestThumbnails,
  thumbnailPictures,
  thumbnailSchema,
} from "../planning/publishing.ts";
import type { Finding } from "../production/quality.ts";
import { documentaryCost } from "../planning/cost.ts";
import { DELIVERIES, voiceFor } from "../planning/delivery.ts";
import { askAgain, clipState, estimateClips, ownClips, replaceWithClip, reviewSceneClip, sendClips, setClipPrompt, useOwnClip } from "../planning/clips.ts";
import {
  chooseCandidate,
  DEFAULT_VOICE,
  latestPlan,
  PLAN_JOB,
  planEstimate,
  retryPlan,
  searchScene,
  setVisual,
  startPlan,
  type PlanningDeps,
} from "../planning/engine.ts";
import type { SceneData } from "../planning/model.ts";
import { produce } from "../planning/produce.ts";
import { getVideoSettings, setVideoSettings } from "../pricing/budget.ts";
import { PRODUCTION_JOB, productionStatus, startProduction, type OutputSettings } from "../production/pipeline.ts";
import type { Script } from "../production/script.ts";
import { imagesIn } from "../render/templates.ts";
import { latestRun } from "../scriptwriting/engine.ts";
import { chaptersOf } from "../scriptwriting/factcheck.ts";
import type { ScriptParams } from "../scriptwriting/model.ts";
import { versionsOf } from "../scriptwriting/editing.ts";
import { priceOrNull } from "../services/llm.ts";
import { narrate, SENTENCE_GAP_SECONDS } from "../tts/narration.ts";
import { getProject, listProjects } from "../services/projects.ts";
import {
  API,
  type KeyInfo,
  type OwnClip,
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
    const base = { prompt: data.ai.prompt, replacement, url: null, error: null, costMicros: null };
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
    if (!plan || plan.job.type !== PLAN_JOB || !queue.cancel(plan.jobId)) throw new Error("No scenes are being planned");
    return { id };
  });

  server.post(`${API}/projects/:id/scenes/cards`, async (request) => ({
    rewritten: await rewriteCards(planning, project(request.params).id),
  }));

  server.post(`${API}/projects/:id/scenes/:key/choose`, async (request) => {
    await chooseCandidate(...at(request.params), z.object({ index: z.number().int() }).parse(request.body).index);
    return {};
  });
  server.post(`${API}/projects/:id/scenes/:key/search`, async (request) => {
    const body = z
      .object({ query: z.string().trim().min(2).max(100), kind: z.enum(["video", "image"]).default("video") })
      .parse(request.body);
    await searchScene(...at(request.params), body.query, body.kind);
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

  server.post(`${API}/projects/:id/scenes/:key/replace`, async (request) => {
    await replaceWithClip(...at(request.params));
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

  server.get(`${API}/production`, async (): Promise<ProductionInfo[]> => {
    // The latest production of each documentary.
    const latest = new Map(productionJobsOf().map((j) => [(j.payload as Payload).projectId, j]));
    const titles = new Map(listProjects(db).map((p) => [p.id, p.title]));
    return [...latest.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((job) => {
        const { projectId, script, output } = job.payload as Payload;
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
          videoUrl: video ? fileUrl(video) : null,
          descriptionUrl: description && existsSync(toAbsolute(dataDir, description)) ? fileUrl(description) : null,
          quality: (render?.config as { quality?: Finding[] } | undefined)?.quality ?? [],
          ideas,
          kitDescription:
            ideas && description && existsSync(toAbsolute(dataDir, description))
              ? kitDescription(ideas, readFileSync(toAbsolute(dataDir, description), "utf8"))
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
  });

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
