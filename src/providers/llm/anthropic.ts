import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { LlmError, parseAnswer, type LlmProvider, type LlmRequest, type LlmResult } from "./types.ts";

/** Models for which the API can rerun a declined request on another model by itself. */
const WITH_FALLBACK = ["claude-opus-5-5", "claude-sonnet-5-5"];

export class AnthropicProvider implements LlmProvider {
  readonly id = "anthropic";
  readonly name = "Claude API";
  readonly billing = "per_token";
  // Current Claude models reject temperature; effort is the control they offer.
  readonly supportsTemperature = false;
  readonly supportsImages = true;
  readonly keyVariable = "ANTHROPIC_API_KEY";
  readonly models = [
    { id: "claude-opus-5-5", name: "Claude Opus 5.5" },
    { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
  ];

  private readonly apiKey: () => string | undefined;
  private readonly createClient: (apiKey: string) => Anthropic;

  constructor(options: { apiKey: () => string | undefined; createClient?: (apiKey: string) => Anthropic }) {
    this.apiKey = options.apiKey;
    // No SDK retries: a request that timed out may already have been billed.
    this.createClient = options.createClient ?? ((apiKey) => new Anthropic({ apiKey, maxRetries: 0 }));
  }

  private client(): Anthropic {
    const key = this.apiKey();
    if (!key) throw new LlmError("No Claude API key is configured.", { billed: "no" });
    return this.createClient(key);
  }

  async check(model: string): Promise<{ ok: boolean; message: string }> {
    try {
      const info = await this.client().models.retrieve(model);
      return { ok: true, message: `Connected. ${info.display_name} is available.` };
    } catch (error) {
      return { ok: false, message: describe(error).message };
    }
  }

  async generate<T>(request: LlmRequest<T>): Promise<LlmResult<T>> {
    const client = this.client();
    const { type, schema } = zodOutputFormat(request.schema);
    let message;
    try {
      message = await client.beta.messages
        .stream(
          {
            model: request.model,
            max_tokens: request.maxOutputTokens,
            system: request.system,
            messages: [
              {
                role: "user",
                content: request.images?.length
                  ? [
                      ...request.images.map((image) => ({
                        type: "image" as const,
                        source: { type: "base64" as const, media_type: image.mediaType, data: image.data },
                      })),
                      { type: "text" as const, text: request.prompt },
                    ]
                  : request.prompt,
              },
            ],
            output_config: { format: { type, schema }, ...(request.effort && { effort: request.effort }) },
            ...(WITH_FALLBACK.includes(request.model) && {
              betas: ["server-side-fallback-2026-07-01" as const],
              fallbacks: "default" as const,
            }),
          },
          { signal: request.signal },
        )
        .finalMessage();
    } catch (error) {
      throw describe(error);
    }

    const usage = {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
    };
    const spent = (reason: string) => new LlmError(reason, { billed: "yes", usage, model: message.model });
    if (message.stop_reason === "refusal") throw spent("Claude declined this request.");
    if (message.stop_reason === "max_tokens") throw spent("The answer was cut off at the output limit.");

    // After a fallback, only what follows the last switch is the answer.
    const from = message.content.findLastIndex((block) => block.type === "fallback") + 1;
    const text = message.content
      .slice(from)
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("");
    try {
      return { data: parseAnswer(request.schema, text), model: message.model, usage };
    } catch (error) {
      throw spent(`The answer did not have the expected form: ${(error as Error).message}`);
    }
  }
}

function describe(error: unknown): LlmError {
  if (error instanceof LlmError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof Anthropic.AuthenticationError) {
    return new LlmError("The Claude API key was rejected.", { billed: "no" });
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new LlmError(`Claude API rate limit reached. ${message}`, { billed: "no", retryable: true });
  }
  if (
    error instanceof Anthropic.BadRequestError ||
    error instanceof Anthropic.PermissionDeniedError ||
    error instanceof Anthropic.NotFoundError
  ) {
    return new LlmError(message, { billed: "no" });
  }
  if (error instanceof Anthropic.APIError && error.status === 529) {
    return new LlmError("The Claude API is overloaded.", { billed: "no", retryable: true });
  }
  return new LlmError(`The Claude API call did not finish: ${message}`, { billed: "unknown" });
}
