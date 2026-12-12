import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { openDatabase } from "./db/client.ts";
import { JobQueue } from "./jobs/queue.ts";
import { Worker } from "./jobs/worker.ts";
import { resolveDataDir } from "./paths.ts";
import { loadPriceBook } from "./pricing/pricing.ts";
import { PARALLEL_TYPES, parallelHandlers, PRODUCTION_TYPES, productionHandlers, type ProductionDeps } from "./production/pipeline.ts";
import { defaultConcurrency, withTimeLimit } from "./production/resources.ts";
import { FakeVideoProvider } from "./providers/fake.ts";
import { XaiVideoProvider } from "./providers/xai.ts";
import { AnthropicProvider } from "./providers/llm/anthropic.ts";
import { ClaudeCodeProvider } from "./providers/llm/claude-code.ts";
import { LlmRegistry } from "./providers/llm/types.ts";
import { OpenAlexSearch } from "./providers/search/openalex.ts";
import { TavilySearch } from "./providers/search/tavily.ts";
import { WikipediaSearch } from "./providers/search/wikipedia.ts";
import { LibraryOfCongressSearch } from "./providers/stock/loc.ts";
import { NasaSearch } from "./providers/stock/nasa.ts";
import { PexelsSearch } from "./providers/stock/pexels.ts";
import { PixabaySearch } from "./providers/stock/pixabay.ts";
import { WikimediaSearch } from "./providers/stock/wikimedia.ts";
import { planningHandlers, type PlanningDeps } from "./planning/engine.ts";
import { factCheckHandlers } from "./scriptwriting/factcheck.ts";
import { scriptHandlers, type ScriptDeps } from "./scriptwriting/engine.ts";
import { retellHandlers } from "./scriptwriting/retell.ts";
import { getContact } from "./services/research-settings.ts";
import { ProviderRegistry } from "./providers/registry.ts";
import { ClipRenderer } from "./render/clip.ts";
import { PlaywrightSceneRenderer, type SceneRenderer } from "./render/renderer.ts";
import { Credentials } from "./services/credentials.ts";
import { VIDEO_JOB, VIDEO_SEND_JOB, videoJobHandler, type GenerationDeps } from "./services/generation.ts";
import { createCutter, createSegmenter, type Cutter } from "./media/cutout.ts";
import type { LlmDeps } from "./services/llm.ts";
import { SpeechRouter } from "./services/speech.ts";
import { KokoroEngine } from "./tts/kokoro.ts";
import type { TtsEngine } from "./tts/types.ts";

/** Wires the application together; the CLI and the future HTTP API both start here. */
export function createApp(
  options: {
    dataDir?: string;
    pollMs?: number;
    log?: (message: string) => void;
    tts?: TtsEngine;
    renderer?: SceneRenderer;
    cutter?: Cutter;
  } = {},
) {
  const dataDir = resolveDataDir(options.dataDir);
  const db = openDatabase(dataDir);
  const credentials = new Credentials(dataDir);
  const deps: GenerationDeps = {
    db,
    dataDir,
    queue: new JobQueue(db),
    // Register real providers here; nothing else needs to change.
    registry: new ProviderRegistry()
      .register(new FakeVideoProvider())
      .register(new XaiVideoProvider({ apiKey: () => credentials.get("xai", "XAI_API_KEY"), dataDir })),
    prices: loadPriceBook(),
    pollMs: options.pollMs ?? 2_000,
    log: options.log,
  };
  const llm: LlmDeps = {
    db,
    prices: deps.prices,
    credentials,
    // Language model providers: add one here and it appears in the settings.
    registry: new LlmRegistry()
      .register(new AnthropicProvider({ apiKey: () => credentials.get("anthropic", "ANTHROPIC_API_KEY") }))
      .register(new ClaudeCodeProvider()),
  };
  const scripts: ScriptDeps = {
    queue: deps.queue,
    llm,
    // Search providers: research uses every one that is ready.
    search: [
      new WikipediaSearch({ contact: () => getContact(db) }),
      new OpenAlexSearch(),
      new TavilySearch({ apiKey: () => credentials.get("tavily", "TAVILY_API_KEY") }),
    ],
  };
  const modelDir = process.env.DOCUMENTARY_MODEL_DIR || path.join(dataDir, "cache", "models");
  const production: ProductionDeps = {
    db,
    dataDir,
    queue: deps.queue,
    tts: new SpeechRouter(options.tts ?? new KokoroEngine(modelDir), {
      db,
      dataDir,
      prices: llm.prices,
      apiKey: () => credentials.get("xai", "XAI_API_KEY"),
    }),
    renderer: new ClipRenderer(options.renderer ?? withTimeLimit(new PlaywrightSceneRenderer(dataDir)), dataDir),
    log: options.log,
  };
  // Tests that stand in for the cutter get no model either.
  const segmenter = options.cutter ? undefined : createSegmenter(modelDir);
  const planning: PlanningDeps = {
    llm,
    production,
    generation: deps,
    cutter: options.cutter ?? createCutter(modelDir, path.join(dataDir, "cache", "cutouts"), segmenter),
    segmenter,
    // Footage libraries: every one that is ready is searched.
    stock: [
      new PexelsSearch({ apiKey: () => credentials.get("pexels", "PEXELS_API_KEY") }),
      new PixabaySearch({ apiKey: () => credentials.get("pixabay", "PIXABAY_API_KEY") }),
      new WikimediaSearch({ contact: () => getContact(db) }),
      new NasaSearch(),
      new LibraryOfCongressSearch({ contact: () => getContact(db) }),
    ],
  };
  const productionJobs = productionHandlers(production, { pollMs: options.pollMs });
  // Everything that is written or looked up: scripts, fact checks and scene plans.
  const writingJobs = { ...scriptHandlers(scripts), ...factCheckHandlers(scripts), ...retellHandlers(scripts), ...planningHandlers(planning) };
  const video = videoJobHandler(deps);
  const worker = new Worker(deps.queue, { [VIDEO_JOB]: video, [VIDEO_SEND_JOB]: video, ...productionJobs, ...writingJobs });
  const writingWorker = new Worker(deps.queue, writingJobs);
  // Only clips the owner confirmed in the interface; see VIDEO_SEND_JOB.
  const clipWorker = new Worker(deps.queue, { [VIDEO_SEND_JOB]: video });
  // Never handles video jobs, so producing a script cannot call a video provider.
  const productionWorker = new Worker(deps.queue, productionJobs);

  /**
   * Runs queued production work until there is none. With a concurrency above 1, that many
   * scenes render (or segments encode) at once beside a worker for everything else.
   */
  async function runProduction(run: { concurrency?: number; signal?: AbortSignal } = {}): Promise<void> {
    const concurrency = run.concurrency ?? defaultConcurrency();
    const { signal } = run;
    if (concurrency > 1) {
      const lead = new Worker(
        deps.queue,
        Object.fromEntries(Object.entries(productionJobs).filter(([type]) => !PARALLEL_TYPES.includes(type))),
      );
      const finished = new AbortController();
      const stop = signal ? AbortSignal.any([signal, finished.signal]) : finished.signal;
      // The lead starts first, so a pending cancellation reaches the steps before they are taken.
      const leading = lead.run({ untilIdle: true, signal });
      const pool = Array.from({ length: concurrency }, (_, i) =>
        new Worker(deps.queue, parallelHandlers(productionJobs, i)).run({ signal: stop }),
      );
      try {
        await leading;
        // Scenes queued on their own, as when the editor redraws changed scenes, have no lead
        // step: the lead is idle at once, so the pool keeps going until they are all done.
        while (!stop.aborted && deps.queue.pending(PARALLEL_TYPES) > 0) {
          await sleep(500, undefined, { signal: stop }).catch(() => {});
        }
      } finally {
        finished.abort();
        await Promise.all(pool);
      }
    }
    // Does all the work when not parallel; otherwise clears anything left, such as cancellations.
    await productionWorker.run({ untilIdle: true, signal });
  }

  /** The work the interface does while it is open. */
  async function serveWork(signal: AbortSignal): Promise<void> {
    const productions = async () => {
      while (!signal.aborted) {
        if (deps.queue.pending(PRODUCTION_TYPES) > 0) await runProduction({ signal });
        else await sleep(1_000, undefined, { signal }).catch(() => {});
      }
    };
    await Promise.all([writingWorker.run({ signal }), clipWorker.run({ signal }), productions()]);
  }

  return {
    ...deps,
    generation: deps,
    llm,
    scripts,
    planning,
    production,
    modelDir,
    worker,
    productionWorker,
    runProduction,
    serveWork,
    close: () => db.$client.close(),
  };
}
