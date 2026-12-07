import { z } from "zod";

export const videoRequestSchema = z.object({
  prompt: z.string().trim().min(1),
  durationSeconds: z.number().positive(),
  resolution: z.enum(["480p", "720p", "1080p", "4k"]),
  aspectRatio: z.enum(["16:9", "9:16", "1:1"]),
  /** Data-directory-relative path; its presence makes this an image-to-video request. */
  sourceImage: z.string().optional(),
  referenceImages: z.array(z.string()).optional(),
  audio: z.boolean().optional(),
  seed: z.number().int().optional(),
});

export type VideoRequest = z.infer<typeof videoRequestSchema>;

export interface ModelCapabilities {
  id: string;
  resolutions: VideoRequest["resolution"][];
  aspectRatios: VideoRequest["aspectRatio"][];
  maxDurationSeconds: number;
  wholeSeconds?: boolean;
  textToVideo: boolean;
  imageToVideo: boolean;
  maxReferenceImages: number;
  audio: boolean;
  seed: boolean;
  limitations: string[];
}

export interface ProviderCapabilities {
  models: ModelCapabilities[];
}

export type ProviderStatus =
  | { state: "running" }
  | { state: "succeeded"; costUsd?: number }
  | { state: "failed"; error: string; costUsd?: number };

/**
 * `accepted: "no"` means the provider certainly did not start (or bill) the work.
 * Any other error from generate() is treated as possibly billed.
 */
export class ProviderError extends Error {
  readonly accepted: "no" | "unknown";
  readonly retryable: boolean;

  constructor(message: string, options: { accepted: "no" | "unknown"; retryable: boolean }) {
    super(message);
    this.accepted = options.accepted;
    this.retryable = options.retryable;
  }
}

export interface VideoGenerationProvider {
  readonly id: string;
  /** Simulated providers are budgeted separately from real money. */
  readonly simulated: boolean;
  /** Never chosen automatically; the request must name it. */
  readonly optIn?: boolean;
  getCapabilities(): Promise<ProviderCapabilities>;
  generate(model: string, request: VideoRequest, options: { idempotencyKey: string }): Promise<{ jobId: string }>;
  getStatus(jobId: string): Promise<ProviderStatus>;
  download(jobId: string, destinationPath: string, signal?: AbortSignal): Promise<{ mimeType: string }>;
  cancel?(jobId: string): Promise<void>;
}
