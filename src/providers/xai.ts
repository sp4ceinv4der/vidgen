// xAI's video API (Grok Imagine). https://docs.x.ai/developers/model-capabilities/video/overview
// It documents no idempotency key, list or cancel operation, so a submission whose outcome is
// unknown is left for the owner to check rather than sent again.
import { createWriteStream } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { runTool } from "../ffmpeg.ts";
import { toAbsolute } from "../paths.ts";
import {
  ProviderError,
  type ProviderCapabilities,
  type ProviderStatus,
  type VideoGenerationProvider,
  type VideoRequest,
} from "./types.ts";

const API = "https://api.x.ai/v1/videos";
const TICKS_PER_USD = 10_000_000_000;
const MODEL = "grok-imagine-video-1.5-lite";

interface Status {
  status: "pending" | "done" | "failed";
  video?: { url?: string; respect_moderation?: boolean };
  error?: { code?: string; message?: string };
  usage?: { cost_in_usd_ticks?: number };
}

export class XaiVideoProvider implements VideoGenerationProvider {
  readonly id = "xai";
  readonly simulated = false;
  /** Costs money, so it is used only when asked for by name. */
  readonly optIn = true;
  private readonly apiKey: () => string | undefined;
  private readonly dataDir: string;
  private readonly fetcher: typeof fetch;

  constructor(options: { apiKey: () => string | undefined; dataDir: string; fetcher?: typeof fetch }) {
    this.apiKey = options.apiKey;
    this.dataDir = options.dataDir;
    this.fetcher = options.fetcher ?? fetch;
  }

  async getCapabilities(): Promise<ProviderCapabilities> {
    return {
      models: [
        {
          id: MODEL,
          resolutions: ["480p", "720p", "1080p"],
          aspectRatios: ["16:9", "9:16", "1:1"],
          maxDurationSeconds: 15,
          wholeSeconds: true,
          textToVideo: true,
          imageToVideo: true,
          maxReferenceImages: 0,
          audio: true,
          seed: false,
          limitations: ["No reference images or keyframes", "1080p is upscaled from 720p"],
        },
      ],
    };
  }

  async generate(model: string, request: VideoRequest): Promise<{ jobId: string }> {
    const key = this.apiKey();
    if (!key) throw refused("No xAI API key. Run: npm run cli -- key xai");
    const body = {
      model,
      prompt: request.prompt,
      duration: request.durationSeconds,
      resolution: request.resolution,
      aspect_ratio: request.aspectRatio,
      // Narration is our own; xAI adds sound unless told not to.
      generate_audio: request.audio ?? false,
      ...(request.sourceImage && { image: { url: await this.dataUrl(request.sourceImage, request.aspectRatio) } }),
    };
    const response = await this.fetcher(`${API}/generations`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) {
      const message = `xAI answered ${response.status}: ${(await response.text()).slice(0, 300)}`;
      // A client error means nothing was started. Anything else may have been.
      if (response.status === 429) throw new ProviderError(message, { accepted: "no", retryable: true });
      if (response.status >= 400 && response.status < 500) throw refused(message);
      throw new ProviderError(message, { accepted: "unknown", retryable: false });
    }
    const { request_id } = (await response.json()) as { request_id?: string };
    if (!request_id) throw new ProviderError("xAI sent no request id", { accepted: "unknown", retryable: false });
    return { jobId: request_id };
  }

  async getStatus(jobId: string): Promise<ProviderStatus> {
    const result = await this.status(jobId);
    const ticks = result.usage?.cost_in_usd_ticks;
    const costUsd = ticks === undefined ? undefined : ticks / TICKS_PER_USD;
    if (result.status === "pending") return { state: "running" };
    if (result.status === "failed") {
      const error = `${result.error?.code ?? "failed"}: ${result.error?.message ?? "no details"}`;
      return { state: "failed", error, costUsd };
    }
    if (result.video?.respect_moderation === false || !result.video?.url) {
      return { state: "failed", error: "The video was withheld by xAI's moderation", costUsd };
    }
    return { state: "succeeded", costUsd };
  }

  async download(jobId: string, destinationPath: string, signal?: AbortSignal): Promise<{ mimeType: string }> {
    // The address is temporary, so it is asked for afresh each time.
    const url = (await this.status(jobId)).video?.url;
    if (!url?.startsWith("https://")) throw new Error("xAI gave no video address");
    const limit = AbortSignal.timeout(5 * 60_000);
    const response = await this.fetcher(url, { signal: signal ? AbortSignal.any([signal, limit]) : limit });
    if (!response.ok || !response.body) throw new Error(`The video download answered ${response.status}`);
    await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(destinationPath));
    return { mimeType: "video/mp4" };
  }

  private async status(jobId: string): Promise<Status> {
    const key = this.apiKey();
    if (!key) throw new Error("No xAI API key. Run: npm run cli -- key xai");
    const response = await this.fetcher(`${API}/${encodeURIComponent(jobId)}`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`xAI answered ${response.status} when asked about the video`);
    return (await response.json()) as Status;
  }

  /** The output takes the input picture's shape, so the picture is cropped to the wanted one. */
  private async dataUrl(relativePath: string, aspectRatio: VideoRequest["aspectRatio"]): Promise<string> {
    const [wide, high] = aspectRatio.split(":").map(Number) as [number, number];
    const cropped = `${toAbsolute(this.dataDir, relativePath)}.crop.part`;
    try {
      await runTool("ffmpeg", [
        "-y", "-v", "error", "-i", toAbsolute(this.dataDir, relativePath),
        "-vf", `crop='min(iw,ih*${wide}/${high})':'min(ih,iw*${high}/${wide})',scale='min(1920,iw)':-2`,
        "-frames:v", "1", "-c:v", "mjpeg", "-q:v", "2", "-f", "image2", cropped,
      ]);
      return `data:image/jpeg;base64,${(await readFile(cropped)).toString("base64")}`;
    } catch (error) {
      throw refused(`The source picture could not be prepared: ${(error as Error).message}`);
    } finally {
      await rm(cropped, { force: true });
    }
  }
}

const refused = (message: string) => new ProviderError(message, { accepted: "no", retryable: false });
