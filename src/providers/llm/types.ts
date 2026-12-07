// What any language model has to offer. Prompts and rules live outside providers, so adding
// one means implementing LlmProvider and registering it in src/app.ts.
import type { z } from "zod";

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export interface LlmImage {
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  /** Base64. */
  data: string;
}

export interface LlmRequest<T> {
  model: string;
  system: string;
  prompt: string;
  /** Pictures shown before the prompt; only for providers with supportsImages. */
  images?: LlmImage[];
  /** The answer must match this. */
  schema: z.ZodType<T>;
  maxOutputTokens: number;
  effort?: Effort;
  /** Ignored by providers that do not support it. */
  temperature?: number;
  signal?: AbortSignal;
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface LlmResult<T> {
  data: T;
  /** The model that answered, which can differ from the one asked for. */
  model: string;
  usage: LlmUsage;
}

export class LlmError extends Error {
  /** "unknown" means the request may have been billed, so it must not be repeated automatically. */
  readonly billed: "no" | "yes" | "unknown";
  readonly retryable: boolean;
  readonly usage?: LlmUsage;
  readonly model?: string;

  constructor(
    message: string,
    details: { billed: "no" | "yes" | "unknown"; retryable?: boolean; usage?: LlmUsage; model?: string },
  ) {
    super(message);
    this.billed = details.billed;
    this.retryable = details.retryable ?? false;
    this.usage = details.usage;
    this.model = details.model;
  }
}

export interface LlmProvider {
  readonly id: string;
  readonly name: string;
  /** per_token costs money for each call; subscription counts against a plan's limits instead. */
  readonly billing: "per_token" | "subscription";
  readonly supportsTemperature: boolean;
  readonly supportsImages?: boolean;
  /** Suggestions, best first. Other model ids can be configured. */
  readonly models: { id: string; name: string }[];
  /** Environment variable for the API key, if the provider needs one. */
  readonly keyVariable?: string;
  /** Whether the provider can be used now, without spending anything. */
  check(model: string): Promise<{ ok: boolean; message: string }>;
  generate<T>(request: LlmRequest<T>): Promise<LlmResult<T>>;
}

export class LlmRegistry {
  private readonly providers = new Map<string, LlmProvider>();

  register(provider: LlmProvider): this {
    if (this.providers.has(provider.id)) throw new Error(`Provider ${provider.id} is already registered`);
    this.providers.set(provider.id, provider);
    return this;
  }

  get(id: string): LlmProvider {
    const provider = this.providers.get(id);
    if (!provider) throw new Error(`Unknown AI provider ${id}`);
    return provider;
  }

  list(): LlmProvider[] {
    return [...this.providers.values()];
  }
}

/** Reads a model's JSON answer; throws with what was wrong. */
export function parseAnswer<T>(schema: z.ZodType<T>, text: string): T {
  return schema.parse(JSON.parse(text));
}
