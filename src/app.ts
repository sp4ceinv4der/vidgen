import path from "node:path";
import { openDatabase } from "./db/client.ts";
import { JobQueue } from "./jobs/queue.ts";
import { Worker } from "./jobs/worker.ts";
import { resolveDataDir } from "./paths.ts";
import { loadPriceBook } from "./pricing/pricing.ts";
import { PARALLEL_TYPES, parallelHandlers, productionHandlers, type ProductionDeps } from "./production/pipeline.ts";
import { defaultConcurrency, withTimeLimit } from "./production/resources.ts";
import { FakeVideoProvider } from "./providers/fake.ts";
import { XaiVideoProvider } from "./providers/xai.ts";
import { AnthropicProvider } from "./providers/llm/anthropic.ts";
import { ClaudeCodeProvider } from "./providers/llm/claude-code.ts";
import { LlmRegistry } from "./providers/llm/types.ts";
import { OpenAlexSearch } from "./providers/search/openalex.ts";
import { TavilySearch } from "./providers/search/tavily.ts";
import { WikipediaSearch } from "./providers/search/wikipedia.ts";
import { scriptHandlers, type ScriptDeps } from "./scriptwriting/engine.ts";
import { getContact } from "./services/research-settings.ts";
import { ProviderRegistry } from "./providers/registry.ts";
import { ClipRenderer } from "./render/clip.ts";
import { PlaywrightSceneRenderer, type SceneRenderer } from "./render/renderer.ts";
import { Credentials } from "./services/credentials.ts";
import { VIDEO_JOB, videoJobHandler, type GenerationDeps } from "./services/generation.ts";
import type { LlmDeps } from "./services/llm.ts";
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
    tts: options.tts ?? new KokoroEngine(modelDir),
    renderer: new ClipRenderer(options.renderer ?? withTimeLimit(new PlaywrightSceneRenderer(dataDir)), dataDir),
    log: options.log,
  };
  const productionJobs = productionHandlers(production, { pollMs: options.pollMs });
  const scriptJobs = scriptHandlers(scripts);
  const worker = new Worker(deps.queue, { [VIDEO_JOB]: videoJobHandler(deps), ...productionJobs, ...scriptJobs });
  // Writes scripts only; the interface keeps this one running.
  const scriptWorker = new Worker(deps.queue, scriptJobs);
  // Never handles video.generate, so producing a script cannot call a video provider.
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
      } finally {
        finished.abort();
        await Promise.all(pool);
      }
    }
    // Does all the work when not parallel; otherwise clears anything left, such as cancellations.
    await productionWorker.run({ untilIdle: true, signal });
  }

  return { ...deps, llm, scripts, scriptWorker, production, modelDir, worker, productionWorker, runProduction, close: () => db.$client.close() };
}
