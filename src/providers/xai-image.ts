// xAI's image generation (Grok Imagine). https://docs.x.ai/developers/model-capabilities/images/generation
// Paid per image. It documents no idempotency key, so a request whose outcome is unknown is
// reported as possibly billed and the caller must not send it again unasked.

const API = "https://api.x.ai/v1/images/generations";
export const IMAGE_MODEL = "grok-imagine-image-2.0";
/** The documented limit per request is 10; thumbnails need only a few to choose from. */
export const MAX_IMAGES = 4;

export class ImageError extends Error {
  /** False when the request was certainly refused before anything was charged. */
  readonly maybeBilled: boolean;

  constructor(message: string, maybeBilled: boolean) {
    super(message);
    this.maybeBilled = maybeBilled;
  }
}

export interface GeneratedImage {
  bytes: Buffer;
  extension: "jpg" | "png";
}

function kindOf(bytes: Buffer): GeneratedImage["extension"] | undefined {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "jpg";
  if (bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return "png";
  return undefined;
}

export async function xaiImages(
  request: { prompt: string; count: number; apiKey: string },
  fetcher: typeof fetch = fetch,
): Promise<GeneratedImage[]> {
  let response: Response;
  let text: string;
  try {
    response = await fetcher(API, {
      method: "POST",
      headers: { authorization: `Bearer ${request.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: IMAGE_MODEL,
        prompt: request.prompt,
        n: request.count,
        aspect_ratio: "16:9",
        resolution: "1k",
        response_format: "b64_json",
      }),
      signal: AbortSignal.timeout(120_000),
    });
    text = await response.text();
  } catch (error) {
    throw new ImageError(`xAI did not answer (${(error as Error).message})`, true);
  }
  if (!response.ok) {
    // A client error, rate limit included, means nothing was generated.
    throw new ImageError(`xAI answered ${response.status}: ${text.slice(0, 300)}`, response.status >= 500);
  }
  let data: { b64_json?: string }[];
  try {
    data = (JSON.parse(text) as { data?: { b64_json?: string }[] }).data ?? [];
  } catch {
    throw new ImageError("xAI sent an answer that could not be read", true);
  }
  const images = data.flatMap((item) => {
    const bytes = Buffer.from(item.b64_json ?? "", "base64");
    const extension = kindOf(bytes);
    return extension ? [{ bytes, extension }] : [];
  });
  if (!images.length) throw new ImageError("xAI returned no pictures (they may have been withheld by moderation)", true);
  return images;
}
