// xAI's text to speech (Grok voices). Paid per character.
// https://docs.x.ai/developers/model-capabilities/audio/text-to-speech
import type { Speech } from "../../tts/types.ts";

const API = "https://api.x.ai/v1/tts";
const SAMPLE_RATE = 24_000;

export class SpeechError extends Error {
  /** False when the request was certainly refused before anything was charged. */
  readonly maybeBilled: boolean;

  constructor(message: string, maybeBilled: boolean) {
    super(message);
    this.maybeBilled = maybeBilled;
  }
}

/** 16-bit mono PCM. */
export async function xaiSpeech(
  request: { text: string; voice: string; speed: number; apiKey: string },
  fetcher: typeof fetch = fetch,
): Promise<Buffer> {
  let response: Response;
  let body: Buffer;
  try {
    response = await fetcher(API, {
      method: "POST",
      headers: { authorization: `Bearer ${request.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        text: request.text,
        voice_id: request.voice,
        language: "auto",
        speed: request.speed,
        output_format: { codec: "pcm", sample_rate: SAMPLE_RATE },
      }),
      signal: AbortSignal.timeout(120_000),
    });
    body = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    throw new SpeechError(`xAI did not answer (${(error as Error).message})`, true);
  }
  if (!response.ok) {
    throw new SpeechError(`xAI answered ${response.status}: ${body.toString("utf8").slice(0, 200)}`, response.status >= 500);
  }
  if (body.length < 2) throw new SpeechError("xAI returned no sound", true);
  return body;
}

export function pcmSpeech(pcm: Buffer): Speech {
  const samples = new Float32Array(Math.floor(pcm.length / 2));
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
  return { samples, sampleRate: SAMPLE_RATE };
}
