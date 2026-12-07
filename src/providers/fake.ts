import { runTool } from "../ffmpeg.ts";
import type { ProviderCapabilities, ProviderStatus, VideoGenerationProvider, VideoRequest } from "./types.ts";

const SIZES: Record<string, string> = {
  "16:9/720p": "1280x720",
  "16:9/1080p": "1920x1080",
  "9:16/720p": "720x1280",
  "9:16/1080p": "1080x1920",
};

interface Ticket {
  readyAt: number;
  size: string;
  seconds: number;
}

/**
 * Offline stand-in for a paid provider: renders a flat colour clip with FFmpeg.
 * The job id carries all state, so polling still works after a restart.
 */
export class FakeVideoProvider implements VideoGenerationProvider {
  readonly id = "fake";
  readonly simulated = true;
  private readonly delayMs: number;

  constructor(delayMs = 1_000) {
    this.delayMs = delayMs;
  }

  async getCapabilities(): Promise<ProviderCapabilities> {
    const shared = {
      aspectRatios: ["16:9", "9:16"] as VideoRequest["aspectRatio"][],
      textToVideo: true,
      maxReferenceImages: 0,
      audio: false,
      seed: false,
      limitations: ["Produces a flat colour placeholder"],
    };
    return {
      models: [
        { ...shared, id: "fake-fast", resolutions: ["720p"], maxDurationSeconds: 8, imageToVideo: false },
        { ...shared, id: "fake-quality", resolutions: ["720p", "1080p"], maxDurationSeconds: 10, imageToVideo: true },
      ],
    };
  }

  async generate(_model: string, request: VideoRequest): Promise<{ jobId: string }> {
    const ticket: Ticket = {
      readyAt: Date.now() + this.delayMs,
      size: SIZES[`${request.aspectRatio}/${request.resolution}`] ?? "1280x720",
      seconds: request.durationSeconds,
    };
    return { jobId: Buffer.from(JSON.stringify(ticket)).toString("base64url") };
  }

  async getStatus(jobId: string): Promise<ProviderStatus> {
    return Date.now() >= this.read(jobId).readyAt ? { state: "succeeded" } : { state: "running" };
  }

  async download(jobId: string, destinationPath: string, signal?: AbortSignal): Promise<{ mimeType: string }> {
    const { size, seconds } = this.read(jobId);
    await runTool(
      "ffmpeg",
      ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=0x334455:s=${size}:r=30:d=${seconds}`, "-c:v", "mpeg4", "-f", "mp4", destinationPath],
      signal,
    );
    return { mimeType: "video/mp4" };
  }

  async cancel(): Promise<void> {}

  private read(jobId: string): Ticket {
    return JSON.parse(Buffer.from(jobId, "base64url").toString("utf8")) as Ticket;
  }
}
