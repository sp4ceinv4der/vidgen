import { writeFile } from "node:fs/promises";
import type { Speech, TtsEngine } from "./types.ts";

export const SENTENCE_GAP_SECONDS = 0.45;
const SILENCE_THRESHOLD = 0.005;
const KEEP_SECONDS = 0.04;

export interface SentenceTiming {
  text: string;
  start: number;
  end: number;
}

/** Removes the model's variable leading and trailing silence, so sentence timings are tight. */
export function trimSilence({ samples, sampleRate }: Speech): Float32Array {
  let first = 0;
  let last = samples.length - 1;
  while (first < samples.length && Math.abs(samples[first]!) < SILENCE_THRESHOLD) first++;
  while (last > first && Math.abs(samples[last]!) < SILENCE_THRESHOLD) last--;
  if (first >= samples.length) throw new Error("Speech engine returned only silence");
  const keep = Math.round(KEEP_SECONDS * sampleRate);
  return samples.subarray(Math.max(0, first - keep), Math.min(samples.length, last + 1 + keep));
}

export function encodeWav(samples: Float32Array, sampleRate: number): Buffer {
  const data = Buffer.alloc(44 + samples.length * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(36 + samples.length * 2, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); // PCM
  data.writeUInt16LE(1, 22); // mono
  data.writeUInt32LE(sampleRate, 24);
  data.writeUInt32LE(sampleRate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((sample, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32767), 44 + i * 2));
  return data;
}

/** Synthesizes sentence by sentence into one WAV and reports where each sentence falls. */
export async function narrate(
  engine: TtsEngine,
  sentences: string[],
  voice: { id: string; speed: number },
  destination: string,
  signal?: AbortSignal,
  /** The same sentences with delivery tags, when there are any; timings keep the plain text. */
  spoken?: string[],
  projectId?: string,
): Promise<SentenceTiming[]> {
  const parts: Float32Array[] = [];
  const timings: SentenceTiming[] = [];
  let sampleRate = 0;
  let length = 0;

  for (const [i, text] of sentences.entries()) {
    signal?.throwIfAborted();
    const speech = await engine.synthesize(spoken?.[i] ?? text, voice, projectId);
    sampleRate = speech.sampleRate;
    if (parts.length > 0) {
      const gap = new Float32Array(Math.round(SENTENCE_GAP_SECONDS * sampleRate));
      parts.push(gap);
      length += gap.length;
    }
    const samples = trimSilence(speech);
    timings.push({ text, start: length / sampleRate, end: (length + samples.length) / sampleRate });
    parts.push(samples);
    length += samples.length;
  }

  const joined = new Float32Array(length);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  await writeFile(destination, encodeWav(joined, sampleRate));
  return timings;
}
