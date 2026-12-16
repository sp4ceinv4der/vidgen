import { randomUUID } from "node:crypto";
import { youtubeCommands } from "./youtube/cli.ts";
import { agentsCommands } from "./agents/cli.ts";
import { readFileSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Command, InvalidArgumentError } from "commander";
import { z } from "zod";
import { createApp } from "./app.ts";
import { runTool } from "./ffmpeg.ts";
import { getAnimation, listAnimations, reviewAnimation, type ReviewStatus } from "./library/animations.ts";
import { getBudgetSettings, getVideoSettings, monthlySpend, projectSpend, setBudgetSettings, setVideoSettings } from "./pricing/budget.ts";
import { formatUsd, toMicros } from "./pricing/pricing.ts";
import { productionResult, productionStatus, shortsForRender, startProduction } from "./production/pipeline.ts";
import { defaultConcurrency, freeDiskBytes, watchResources } from "./production/resources.ts";
import { loadScript } from "./production/script.ts";
import { clockRange, type OwnerShort, type TimeRange } from "./production/shorts.ts";
import type { VideoRequest } from "./providers/types.ts";
import { landCrossings } from "./render/map.ts";
import { launchBrowser } from "./render/renderer.ts";
import { TEMPLATES } from "./render/templates.ts";
import { projectRelativePath, toAbsolute } from "./paths.ts";
import { addMedia, LICENCES, listMedia, mediaReference, type MediaInfo } from "./media/library.ts";
import { castCutout, listCast, ROLES, uncast, VIEWS, type Role, type View } from "./media/cast.ts";
import { cutMotion, describeMotion } from "./media/motion.ts";
import { cutClouds } from "./media/clouds.ts";
import { CUTOUT_PREFIX } from "./planning/cutouts.ts";
import { suggestOverlays } from "./planning/overlays.ts";
import { createCutter } from "./media/cutout.ts";
import { approveThumbnailArt, estimateArt, generateThumbnailArt, listThumbnailArt, rejectThumbnailArt } from "./planning/thumbnail-art.ts";
import { listClips, requestVideo, reviewClip } from "./services/generation.ts";
import { askSecret } from "./services/secret-prompt.ts";
import { createProject, getProject, listProjects } from "./services/projects.ts";

type App = ReturnType<typeof createApp>;

function number(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new InvalidArgumentError("Expected a number.");
  return parsed;
}

/** "2:44,5:56-6:21": start times, each with an optional end. */
function clockRanges(value: string): TimeRange[] {
  try {
    return value.split(",").map(clockRange);
  } catch (error) {
    throw new InvalidArgumentError((error as Error).message);
  }
}

/** A JSON file: {"shorts": [{"parts": ["0:01.8-0:28", "0:41-0:51"], "hook", "title", "hashtags"}]} */
const shortsPlanSchema = z.object({
  shorts: z
    .array(
      z.object({
        parts: z.array(z.string().transform((text) => clockRange(text))).min(1),
        hook: z.string().trim().min(1).max(60).optional(),
        title: z.string().trim().min(1).max(100).optional(),
        hashtags: z.array(z.string()).max(10).optional(),
      }),
    )
    .min(1),
});

async function withApp(action: (app: App) => unknown): Promise<void> {
  const app = createApp({ log: (message) => console.log(message) });
  try {
    await action(app);
  } finally {
    app.close();
  }
}

const program = new Command().name("documentary").description("Local-first documentary production");
youtubeCommands(program);
agentsCommands(program);

program
  .command("doctor")
  .description("Check that this machine can run the platform")
  .action(async () => {
    console.log(`platform  ${process.platform} ${process.arch}`);
    console.log(`node      ${process.version}`);
    for (const tool of ["ffmpeg", "ffprobe"] as const) {
      try {
        console.log(`${tool.padEnd(9)} ${(await runTool(tool, ["-version"])).split(/\r?\n/)[0]}`);
      } catch {
        process.exitCode = 1;
        console.log(`${tool.padEnd(9)} NOT FOUND (install FFmpeg or set ${tool.toUpperCase()}_PATH)`);
      }
    }
    try {
      const encoders = await runTool("ffmpeg", ["-hide_banner", "-encoders"]);
      if (!encoders.includes("libx264")) throw new Error("FFmpeg was built without libx264");
      console.log("libx264   ok");
    } catch (error) {
      process.exitCode = 1;
      console.log(`libx264   MISSING (${error instanceof Error ? error.message.split("\n")[0] : error})`);
    }
    try {
      const browser = await launchBrowser();
      console.log(`chromium  ${browser.version()}`);
      await browser.close();
    } catch {
      process.exitCode = 1;
      console.log("chromium  NOT FOUND (run: npx playwright install chromium)");
    }
    await withApp((app) => console.log(`data      ${app.dataDir} (database ok)`));
  });

program
  .command("setup")
  .description("Download the Kokoro model and prove that local speech synthesis works")
  .action(() =>
    withApp(async (app) => {
      console.log(`Loading Kokoro (first run downloads about 330 MB into ${app.modelDir})`);
      const speech = await app.production.tts.synthesize("Setup complete.", { id: "af_heart", speed: 1 });
      console.log(`Kokoro ok: synthesized ${(speech.samples.length / speech.sampleRate).toFixed(2)}s of speech`);
    }),
  );

program
  .command("produce")
  .description("Produce a narrated video from a script file; run again to resume")
  .argument("<script>", "path to a script JSON file")
  .option("--width <pixels>", "output width", number, 1920)
  .option("--height <pixels>", "output height", number, 1080)
  .option("--fps <fps>", "frame rate", number, 30)
  .option("--concurrency <n>", "scenes to render at once (default depends on the machine)", number)
  .action((file: string, options: { width: number; height: number; fps: number; concurrency?: number }) =>
    withApp(async (app) => {
      const started = Date.now();
      const script = loadScript(path.resolve(file));
      const job = startProduction(app.production, script, options);
      console.log(`project ${(job.payload as { projectId: string }).projectId}  job ${job.id}`);
      const stop = new AbortController();
      process.once("SIGINT", () => {
        console.log("Stopping after the current steps. Press Ctrl+C again to quit now.");
        stop.abort();
      });
      const concurrency = Math.max(1, Math.floor(options.concurrency ?? defaultConcurrency()));
      const resources = watchResources();
      await app.runProduction({ concurrency, signal: stop.signal });

      const result = productionResult(app.production, job.id);
      if (!result) {
        const current = app.queue.get(job.id)!;
        throw new Error(
          current.status === "failed"
            ? `Production failed: ${current.lastError}`
            : "Production is not finished; run the same command to resume.",
        );
      }
      console.log(`video     ${toAbsolute(app.dataDir, result.relativePath)}`);
      console.log(`duration  ${result.durationSeconds.toFixed(2)}s  ${result.width}x${result.height} @ ${result.fps}fps`);
      const { animations } = result.config as { animations: string[] };
      const reused = animations.filter((id) => getAnimation(app.db, id).asset!.createdAt < started).length;
      console.log(`animations ${animations.length - reused} rendered, ${reused} reused from the library`);
      console.log(`took      ${((Date.now() - started) / 1000).toFixed(1)}s  (${concurrency} at a time)`);
      const { peakNodeBytes, lowestFreeBytes } = resources();
      const gb = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GB`;
      console.log(
        `resources peak Node memory ${gb(peakNodeBytes)}, lowest free system memory ${gb(lowestFreeBytes)} ` +
          `of ${gb(os.totalmem())}, free disk ${gb(await freeDiskBytes(app.dataDir))}`,
      );
    }),
  );

program
  .command("status")
  .description("Show how much of a script's production is done and what failed")
  .argument("<script>", "path to a script JSON file")
  .option("--width <pixels>", "output width", number, 1920)
  .option("--height <pixels>", "output height", number, 1080)
  .option("--fps <fps>", "frame rate", number, 30)
  .action((file: string, options: { width: number; height: number; fps: number }) =>
    withApp((app) => {
      const status = productionStatus(app.production, loadScript(path.resolve(file)), options);
      if (!status) return console.log("Not started.");
      console.log(`project    ${status.projectId}`);
      console.log(`narration  ${status.narrated}/${status.total}`);
      console.log(`animations ${status.rendered}/${status.total}`);
      // Segments are only needed until the video exists.
      console.log(`segments   ${status.segments}/${status.total}`);
      console.log(`video      ${status.video ? toAbsolute(app.dataDir, status.video) : "not composed yet"}`);
      for (const job of status.failed) {
        const { sceneId } = job.payload as { sceneId?: string };
        console.log(`failed     ${job.type} ${sceneId ?? ""}  job ${job.id}\n           ${job.lastError}`);
      }
    }),
  );

program
  .command("overlays <project>")
  .description("Draw animations (labels, figures, marks, logos) over the footage scenes where they add something; free")
  .action((projectId: string) =>
    withApp(async (app) => {
      const made = await suggestOverlays(app.planning, projectId, (line) => console.log(line));
      console.log(made.length ? `${made.length} footage scene(s) now have an animation.` : "No footage scene needed an animation.");
    }),
  );

program
  .command("shorts")
  .description("Cut vertical Shorts from a project's finished video (made after every production too)")
  .argument("<project>", "project id or slug")
  .option("--video <file>", "a finished video of the project other than the latest")
  .option("--at <times>", "start each Short at these times instead of choosing, optionally with an end: 2:44,5:56-6:21", clockRanges)
  .option("--plan <file>", "a JSON file naming each Short's parts, hook, title and hashtags")
  .action((id: string, options: { video?: string; at?: TimeRange[]; plan?: string }) =>
    withApp(async (app) => {
      const found = listProjects(app.db).find((p) => p.id === id || p.slug === id);
      if (!found) throw new Error(`Unknown project ${id}`);
      const stop = new AbortController();
      process.once("SIGINT", () => stop.abort());
      const plan: OwnerShort[] | undefined = options.plan
        ? shortsPlanSchema.parse(JSON.parse(readFileSync(path.resolve(options.plan), "utf8"))).shorts
        : options.at?.map((range) => ({ parts: [range] }));
      const { video, shorts } = await shortsForRender(app.production, found.id, { video: options.video, signal: stop.signal, plan });
      console.log(`from      ${toAbsolute(app.dataDir, video)}`);
      for (const short of shorts) {
        console.log(`\n${short.seconds.toFixed(1)}s  ${short.hook.toUpperCase()}  "${short.title}"`);
        console.log(`video     ${toAbsolute(app.dataDir, short.file)}`);
        console.log(`text      ${toAbsolute(app.dataDir, short.description)}`);
      }
    }),
  );

program
  .command("templates")
  .description("List animation templates")
  .action(() => {
    for (const [id, template] of Object.entries(TEMPLATES)) {
      console.log(`${id.padEnd(10)} v${template.version}  ${template.description}`);
    }
  });

const library = program.command("library").description("Rendered animations shared between projects");
const REVIEW_STATUSES = ["needs_review", "approved", "rejected"];

function reviewStatus(value: string): ReviewStatus {
  if (!REVIEW_STATUSES.includes(value)) throw new InvalidArgumentError(`Use ${REVIEW_STATUSES.join(", ")}.`);
  return value as ReviewStatus;
}

library
  .command("list")
  .option("--template <id>")
  .option("--status <status>", "review status", reviewStatus)
  .option("--tag <tag>")
  .action((options: { template?: string; status?: ReviewStatus; tag?: string }) =>
    withApp((app) => {
      const filter = { templateId: options.template, reviewStatus: options.status, tag: options.tag };
      for (const a of listAnimations(app.db, filter)) {
        console.log(
          `${a.id}  ${a.templateId} v${a.templateVersion}  ${a.renderStatus}  ${a.reviewStatus}  ${a.description}`,
        );
      }
    }),
  );

library.command("show <animationId>").action((id: string) =>
  withApp((app) => {
    const { instance, asset, usages } = getAnimation(app.db, id);
    const file = asset && toAbsolute(app.dataDir, asset.relativePath);
    console.log(JSON.stringify({ ...instance, file, asset: asset?.metadata, usedBy: usages }, null, 2));
  }),
);

library
  .command("review")
  .description("Mark an animation approved, rejected or needs_review")
  .argument("<animationId>")
  .argument("<status>", REVIEW_STATUSES.join(", "), reviewStatus)
  .option("--note <text>")
  .action((id: string, status: ReviewStatus, options: { note?: string }) =>
    withApp((app) => {
      reviewAnimation(app.db, id, status, options.note);
      console.log(`${id} is now ${status}`);
    }),
  );

program
  .command("routes")
  .description("Check that the sea routes in a script stay off land")
  .argument("<script>")
  .action((file: string) => {
    for (const scene of loadScript(path.resolve(file)).scenes) {
      if (scene.visual.template !== "map") continue;
      for (const route of scene.visual.routes.filter((r) => r.tone !== "water")) {
        const hits = landCrossings(route.points, scene.visual.routeAllowances);
        const where = hits.slice(0, 6).map(([lon, lat]) => `${lon.toFixed(1)},${lat.toFixed(1)}`).join("  ");
        console.log(`${scene.id} / ${route.label ?? "route"}: ${hits.length ? `${hits.length} points on land: ${where}` : "clear"}`);
        if (hits.length) process.exitCode = 1;
      }
    }
  });

const project = program.command("project").description("Manage projects");

project
  .command("create")
  .argument("<title>")
  .requiredOption("--topic <topic>")
  .option("--video-budget <usd>", "maximum AI video spend for this project", number)
  .action((title: string, options: { topic: string; videoBudget?: number }) =>
    withApp((app) => {
      const created = createProject(app.db, app.dataDir, {
        title,
        topic: options.topic,
        videoBudgetUsd: options.videoBudget,
      });
      console.log(created.id);
    }),
  );

project.command("list").action(() =>
  withApp((app) => {
    for (const p of listProjects(app.db)) {
      const cap = p.videoBudgetMicros === null ? "no cap" : `cap ${formatUsd(p.videoBudgetMicros)}`;
      console.log(`${p.id}  ${p.title}  (video spend ${formatUsd(projectSpend(app.db, p.id))}, ${cap})`);
    }
  }),
);

program
  .command("providers")
  .description("List providers and their models")
  .action(() =>
    withApp(async (app) => {
      for (const provider of app.registry.list()) {
        console.log(`${provider.id}${provider.simulated ? " (simulated)" : ""}`);
        for (const model of (await provider.getCapabilities()).models) {
          console.log(`  ${model.id}  ${model.resolutions.join("/")}  max ${model.maxDurationSeconds}s`);
        }
      }
    }),
  );

program
  .command("generate")
  .description("Queue an AI video clip (run `work` to process it)")
  .argument("<projectId>")
  .argument("<prompt>")
  .option("--duration <seconds>", "clip length", number, 5)
  .option("--resolution <resolution>", "480p, 720p, 1080p or 4k", "720p")
  .option("--image <file>", "start from this picture (image to video)")
  .option("--aspect <ratio>", "16:9, 9:16 or 1:1", "16:9")
  .option("--provider <id>")
  .option("--model <id>")
  .action(
    (
      projectId: string,
      prompt: string,
      options: { duration: number; resolution: string; aspect: string; image?: string; provider?: string; model?: string },
    ) =>
      withApp(async (app) => {
        let sourceImage: string | undefined;
        if (options.image) {
          const name = `source-${randomUUID()}${path.extname(options.image).toLowerCase()}`;
          sourceImage = projectRelativePath(getProject(app.db, projectId).id, "assets", name);
          await copyFile(path.resolve(options.image), toAbsolute(app.dataDir, sourceImage));
        }
        const { generation, job } = await requestVideo(
          app,
          projectId,
          {
            prompt,
            durationSeconds: options.duration,
            resolution: options.resolution as VideoRequest["resolution"],
            aspectRatio: options.aspect as VideoRequest["aspectRatio"],
            sourceImage,
          },
          { provider: options.provider, model: options.model },
        );
        console.log(
          `job ${job.id}  ${generation.provider}/${generation.model}  estimate ${formatUsd(generation.estimatedMicros)}`,
        );
        console.log("Nothing has been sent yet. Run `work --until-idle` to send it.");
      }),
  );

program
  .command("key")
  .description("Save an API key on this machine (typed hidden, never shown)")
  .argument("<provider>", "xai, anthropic, tavily, pexels or pixabay")
  .action((provider: string) =>
    withApp(async (app) => {
      if (!["xai", "anthropic", "tavily", "pexels", "pixabay"].includes(provider)) {
        throw new Error("Use xai, anthropic, tavily, pexels or pixabay");
      }
      const key = await askSecret(`${provider} API key: `);
      if (!/^\S{8,400}$/.test(key)) throw new Error("That does not look like an API key; nothing was saved");
      app.llm.credentials.set(provider, key);
      console.log(`Saved in ${path.join(app.dataDir, "secrets.json")} (outside git).`);
    }),
  );

const mediaCommand = program.command("media").description("Pictures and footage with their licences");

mediaCommand
  .command("add")
  .argument("<file>", "mp4, mov, webm, jpg, png, or mp3, wav, m4a for music")
  .requiredOption("--origin <origin>", "stock, archival or own")
  .requiredOption("--licence <licence>", LICENCES.filter((l) => l !== "ai-generated").join(", "))
  .requiredOption("--credit <text>", "listed in the video description")
  .requiredOption("--description <text>", "what it shows")
  .option("--source-url <url>", "page it came from (required for stock and archival)")
  .action((file: string, options: MediaInfo) =>
    withApp(async (app) => {
      if (options.origin === "generated") throw new Error("Generated clips are added with `clips approve`");
      console.log(mediaReference(await addMedia(app, path.resolve(file), options)));
    }),
  );

mediaCommand
  .command("motion")
  .description("Cut the moving subject out of library footage, frame by frame, for cut-out animation")
  .argument("<reference>", "library footage, as media/<hash>.mp4")
  .option("--start <seconds>", "where to start", Number, 0)
  .option("--seconds <seconds>", "how much to look at: eight gives a walker enough steps to cross the screen once", Number, 8)
  .action((reference: string, options: { start: number; seconds: number }) =>
    withApp(async (app) => {
      const source = listMedia(app.db).find((item) => mediaReference(item) === reference);
      if (!source || source.kind !== "video") throw new Error(`No library footage ${reference}; see \`media list\``);
      const segment = app.planning.segmenter;
      if (!segment) throw new Error("The cut-out model is not available");
      const cut = await cutMotion(segment, toAbsolute(app.dataDir, source.relativePath), path.join(app.dataDir, "cache", "motion", `${source.hash}-${options.start}.png`), options);
      if (!cut) throw new Error("No stretch of a second or more shows the whole subject on its own; try another start");
      // The same work as its source, so the same licence and credit.
      const sheet = await addMedia(app, cut.file, {
        origin: source.origin,
        licence: source.licence,
        credit: source.credit,
        sourceUrl: source.sourceUrl ?? undefined,
        description: describeMotion(cut, source.description),
      } as MediaInfo);
      const { frames, columns, rate, pace } = cut;
      console.log(JSON.stringify({ picture: { file: mediaReference(sheet), credit: sheet.credit, cutout: true }, motion: { frames, columns, rate, pace: Math.round(pace * 100) / 100 } }));
      console.log("Pictures are taken to face right: set flip if this one faces left. (A camera that tracked it can make it seem to move the other way.)");
    }),
  );

mediaCommand
  .command("cloud")
  .description("Cut the whole clouds (up to four) out of a library photograph of a blue sky, soft edges and all, to drift across cut-out scenes")
  .argument("<reference>", "a library photograph, as media/<hash>.jpg")
  .action((reference: string) =>
    withApp(async (app) => {
      const source = listMedia(app.db).find((item) => mediaReference(item) === reference);
      if (!source || source.kind !== "image") throw new Error(`No library photograph ${reference}; see \`media list\``);
      const files = await cutClouds(toAbsolute(app.dataDir, source.relativePath), path.join(app.dataDir, "cache", "cutouts", `${source.hash}-cloud.png`));
      if (!files.length) throw new Error("No whole cloud against a blue sky: the photograph cuts them off, or its sky is not blue");
      for (const file of files) {
        // The same work as its source, so the same licence and credit.
        const cut = await addMedia(app, file, {
          origin: source.origin,
          licence: source.licence,
          credit: source.credit,
          sourceUrl: source.sourceUrl ?? undefined,
          description: `${CUTOUT_PREFIX}a cloud from ${source.description}`,
        } as MediaInfo);
        console.log(JSON.stringify({ file: mediaReference(cut), credit: cut.credit, cutout: true }));
      }
    }),
  );

mediaCommand
  .command("cast")
  .description("Cast a library cut-out you have looked at, so it can play people or vehicles in cut-out scenes; with no reference, list the cast")
  .argument("[reference]", "the cut-out, as media/<hash>.png")
  .option("--role <role>", ROLES.join(", "))
  .option("--view <view>", `${VIEWS.join(", ")}: from the side, from behind or from the front`)
  .option("--faces <side>", "left or right: which way it faces in the picture (for side views)", "right")
  .option("--remove", "take it out of the cast")
  .action((reference: string | undefined, options: { role?: Role; view?: View; faces: string; remove?: boolean }) =>
    withApp((app) => {
      if (!reference) {
        for (const m of listCast(app.db)) console.log(`${m.file}  ${m.role} ${m.view}${m.view === "side" ? ` facing ${m.faces}` : ""}${m.motion ? " (moving)" : ""}`);
        return;
      }
      if (options.remove) return uncast(app.db, reference);
      const role = z.enum(ROLES).parse(options.role);
      const view = z.enum(VIEWS).parse(options.view);
      const faces = z.enum(["left", "right"]).parse(options.faces);
      castCutout(app.db, reference, { role, view, faces });
    }),
  );

mediaCommand
  .command("generate <projectId> <subject>")
  .description("Ask Grok Imagine for pictures of one subject on plain white, to cut out for cut-out scenes (paid); without --confirm only the cost is shown")
  .option("--count <n>", "pictures to ask for, 1 to 4", "1")
  .option("--confirm", "send the request and pay for it")
  .action((projectId: string, subject: string, options: { count: string; confirm?: boolean }) =>
    withApp(async (app) => {
      const count = Number(options.count);
      const estimate = estimateArt(app.llm.prices, count);
      if (estimate === undefined) throw new Error("No price for the xAI image model in config/pricing.json");
      console.log(`Estimated cost: ${formatUsd(estimate)} for ${count} picture(s).`);
      if (!options.confirm) return console.log("Nothing sent. Add --confirm to generate.");
      const deps = { db: app.db, dataDir: app.dataDir, prices: app.llm.prices, apiKey: () => app.llm.credentials.get("xai", "XAI_API_KEY") };
      const names = await generateThumbnailArt(deps, projectId, subject, count, 0, "cutout");
      for (const name of names) console.log(`${name}  ${toAbsolute(app.dataDir, projectRelativePath(projectId, "assets", "cutout-art", name))}`);
    }),
  );

mediaCommand
  .command("keep <projectId> <name>")
  .description("Approve a generated picture: it joins the media library and its subject is cut out, ready to cast")
  .requiredOption("--subject <text>", "what it shows, kept as its description")
  .action((projectId: string, name: string, options: { subject: string }) =>
    withApp(async (app) => {
      const source = await approveThumbnailArt(app, projectId, name, options.subject, "cutout");
      const modelDir = process.env.DOCUMENTARY_MODEL_DIR || path.join(app.dataDir, "cache", "models");
      const file = await createCutter(modelDir, path.join(app.dataDir, "cache", "cutouts"))(toAbsolute(app.dataDir, source.relativePath));
      if (!file) throw new Error(`${mediaReference(source)} is in the library, but its subject could not be cut out`);
      const cut = await addMedia(app, file, {
        origin: "generated",
        licence: "ai-generated",
        credit: source.credit,
        description: `${CUTOUT_PREFIX}${options.subject.trim().slice(0, 200)}`,
      } as MediaInfo);
      console.log(JSON.stringify({ source: mediaReference(source), cutout: mediaReference(cut) }));
    }),
  );

mediaCommand
  .command("discard <projectId> <name>")
  .description("Reject a generated picture made for cut-outs")
  .action((projectId: string, name: string) => withApp((app) => rejectThumbnailArt(app.dataDir, projectId, name, "cutout")));

mediaCommand.command("list").action(() =>
  withApp((app) => {
    for (const item of listMedia(app.db)) {
      const length = item.durationSeconds ? ` ${item.durationSeconds.toFixed(1)}s` : "";
      console.log(`${mediaReference(item)}  ${item.origin}/${item.licence}  ${item.width}x${item.height}${length}  ${item.description}`);
    }
  }),
);

const art = program.command("thumbnail-art").description("Grok-generated thumbnail backgrounds (paid, owner approves each)");

art
  .command("generate <projectId> <subject>")
  .description("Ask Grok Imagine for pictures; without --confirm only the cost is shown")
  .option("--count <n>", "pictures to ask for, 1 to 4", "1")
  .option("--confirm", "send the request and pay for it")
  .action((projectId: string, subject: string, options: { count: string; confirm?: boolean }) =>
    withApp(async (app) => {
      const count = Number(options.count);
      const estimate = estimateArt(app.llm.prices, count);
      if (estimate === undefined) throw new Error("No price for the xAI image model in config/pricing.json");
      console.log(`Estimated cost: ${formatUsd(estimate)} for ${count} picture(s).`);
      if (!options.confirm) return console.log("Nothing sent. Add --confirm to generate.");
      const names = await generateThumbnailArt(
        { db: app.db, dataDir: app.dataDir, prices: app.llm.prices, apiKey: () => app.llm.credentials.get("xai", "XAI_API_KEY") },
        projectId,
        subject,
        count,
      );
      for (const name of names) console.log(`${name}  ${toAbsolute(app.dataDir, projectRelativePath(projectId, "assets", "thumbnail-art", name))}`);
    }),
  );

art.command("list <projectId>").action((projectId: string) =>
  withApp((app) => {
    for (const c of listThumbnailArt(app.dataDir, projectId)) console.log(`${c.name}  ${toAbsolute(app.dataDir, c.relativePath)}`);
  }),
);

art
  .command("approve <projectId> <name>")
  .requiredOption("--subject <text>", "what it shows, kept as its description")
  .description("Add a picture to the media library; thumbnails can then use it")
  .action((projectId: string, name: string, options: { subject: string }) =>
    withApp(async (app) => console.log(mediaReference(await approveThumbnailArt(app, projectId, name, options.subject)))),
  );

art.command("reject <projectId> <name>").action((projectId: string, name: string) =>
  withApp(async (app) => {
    await rejectThumbnailArt(app.dataDir, projectId, name);
    console.log("Rejected and deleted.");
  }),
);

const clips = program.command("clips").description("Review generated AI video clips");

clips.command("list <projectId>").action((projectId: string) =>
  withApp((app) => {
    for (const { generation: g, file } of listClips(app.db, projectId)) {
      const cost = formatUsd(g.actualMicros ?? g.reservedMicros);
      console.log(`${g.id}  ${g.provider}  ${g.status}  ${g.reviewStatus ?? "-"}  ${cost}${g.error ? `  ${g.error}` : ""}`);
      if (file) console.log(`    ${toAbsolute(app.dataDir, file)}`);
    }
  }),
);

clips
  .command("approve <generationId>")
  .description("Add a clip to the media library so scripts can use it")
  .action((id: string) =>
    withApp(async (app) => console.log(mediaReference((await reviewClip(app, id, "approved"))!))),
  );

clips
  .command("reject <generationId>")
  .option("--note <text>")
  .action((id: string, options: { note?: string }) =>
    withApp(async (app) => {
      await reviewClip(app, id, "rejected", options.note);
      console.log("Rejected.");
    }),
  );

program
  .command("work")
  .description("Process queued jobs")
  .option("--until-idle", "exit when the queue is empty")
  .action((options: { untilIdle?: boolean }) =>
    withApp(async (app) => {
      const stop = new AbortController();
      process.once("SIGINT", () => stop.abort());
      process.once("SIGTERM", () => stop.abort());
      await app.worker.run({ untilIdle: options.untilIdle, signal: stop.signal });
    }),
  );

const jobs = program.command("jobs").description("Inspect and cancel jobs");

jobs.command("list").action(() =>
  withApp((app) => {
    for (const job of app.queue.list()) {
      console.log(`${job.id}  ${job.type}  ${job.status}${job.lastError ? `  ${job.lastError}` : ""}`);
    }
  }),
);

jobs.command("show <jobId>").action((jobId: string) =>
  withApp((app) => {
    const job = app.queue.get(jobId);
    if (!job) throw new Error(`Unknown job ${jobId}`);
    console.log(`${job.type}  ${job.status}  attempts ${job.attempts}/${job.maxAttempts}`);
    for (const event of app.queue.events(jobId)) {
      console.log(`  ${new Date(event.createdAt).toISOString()}  ${event.type}  ${event.message ?? ""}`);
    }
  }),
);

jobs.command("retry <jobId>").action((jobId: string) =>
  withApp((app) => {
    if (!app.queue.retry(jobId)) throw new Error("Only failed jobs can be retried");
    console.log("Requeued; run `work` to process it.");
  }),
);

jobs.command("cancel <jobId>").action((jobId: string) =>
  withApp((app) => {
    if (!app.queue.cancel(jobId)) throw new Error("Job is unknown or already finished");
    console.log("Cancellation requested; run `work` to apply it.");
  }),
);

program
  .command("budget")
  .description("Show or change the monthly spending limit")
  .option("--limit <usd>", "monthly limit", number)
  .option("--warn-at <fraction>", "warn from this fraction of the limit (0-1)", number)
  .option("--video-per-project <usd>", "AI video spend allowed per documentary", number)
  .option("--max-ai-clips <n>", "approved AI clips allowed per documentary", number)
  .action((options: { limit?: number; warnAt?: number; videoPerProject?: number; maxAiClips?: number }) =>
    withApp((app) => {
      const video = setVideoSettings(app.db, {
        ...(options.videoPerProject !== undefined && { maxUsdPerProject: options.videoPerProject }),
        ...(options.maxAiClips !== undefined && { maxApprovedClipsPerProject: options.maxAiClips }),
      });
      console.log(`AI video   ${formatUsd(toMicros(video.maxUsdPerProject))} and ${video.maxApprovedClipsPerProject} approved clips per documentary`);
      const changes = {
        ...(options.limit !== undefined && { monthlyLimitUsd: options.limit }),
        ...(options.warnAt !== undefined && { warnAtFraction: options.warnAt }),
      };
      const settings = Object.keys(changes).length ? setBudgetSettings(app.db, changes) : getBudgetSettings(app.db);
      console.log(`limit      ${formatUsd(toMicros(settings.monthlyLimitUsd))} per month (UTC)`);
      console.log(`spent      ${formatUsd(monthlySpend(app.db, Date.now(), false))}`);
      console.log(`simulated  ${formatUsd(monthlySpend(app.db, Date.now(), true))}`);
    }),
  );

try {
  await program.parseAsync();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
// A render abandoned after its time limit can leave a browser that would keep the process alive.
setTimeout(() => process.exit(), 5_000).unref();
