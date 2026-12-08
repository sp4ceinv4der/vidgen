// Chooses who speaks: the local engine, or a paid Grok voice. Paid speech is budgeted before it
// is sent, and kept by its content so the same line is never paid for twice.
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { aiCalls } from "../db/schema.ts";
import { NonRetryableError } from "../jobs/worker.ts";
import { BudgetExceededError, reserveAiCall } from "../pricing/budget.ts";
import { characterCost, type PriceBook } from "../pricing/pricing.ts";
import { pcmSpeech, SpeechError, xaiSpeech } from "../providers/tts/xai.ts";
import { stripTags } from "../tts/tags.ts";
import type { Speech, TtsEngine } from "../tts/types.ts";

export const GROK_PREFIX = "grok:";
export const SPEECH_MODEL = "grok-tts";

/** The name a paid line is kept and recorded under. */
export const speechKey = (text: string, voice: string, speed: number) =>
  createHash("sha256").update(JSON.stringify([SPEECH_MODEL, voice, speed, text])).digest("hex");

export class SpeechRouter implements TtsEngine {
  private readonly local: TtsEngine;
  private readonly options: { db: Db; dataDir: string; prices: PriceBook; apiKey: () => string | undefined; fetcher?: typeof fetch };
  private readonly inFlight = new Map<string, Promise<Buffer>>();

  constructor(local: TtsEngine, options: SpeechRouter["options"]) {
    this.local = local;
    this.options = options;
  }

  get id(): string {
    return this.local.id;
  }

  async synthesize(text: string, voice: { id: string; speed: number }, projectId?: string): Promise<Speech> {
    if (!voice.id.startsWith(GROK_PREFIX)) return this.local.synthesize(stripTags(text), voice);
    const name = voice.id.slice(GROK_PREFIX.length);
    const key = speechKey(text, name, voice.speed);
    let pending = this.inFlight.get(key);
    if (!pending) {
      pending = this.paid(key, text, name, voice.speed, projectId).finally(() => this.inFlight.delete(key));
      this.inFlight.set(key, pending);
    }
    return pcmSpeech(await pending);
  }

  private async paid(key: string, text: string, voice: string, speed: number, projectId?: string): Promise<Buffer> {
    const { db, dataDir, prices, apiKey, fetcher } = this.options;
    const file = path.join(dataDir, "cache", "speech", `${key}.pcm`);
    if (existsSync(file)) return readFile(file);

    const secret = apiKey();
    if (!secret) throw new NonRetryableError("Grok voices need an xAI API key. Add it in Settings.");
    const estimate = characterCost(prices, "xai", SPEECH_MODEL, text.length);
    if (estimate === undefined) throw new NonRetryableError(`No price for xai ${SPEECH_MODEL} in config/pricing.json.`);

    // A request that was interrupted may have been charged: stop once, so it is not repeated unasked.
    const purpose = `speech:${key}`;
    const interrupted = db
      .update(aiCalls)
      .set({ status: "needs_review", error: "Interrupted" })
      .where(and(eq(aiCalls.purpose, purpose), eq(aiCalls.status, "reserved")))
      .run();
    if (interrupted.changes > 0) {
      throw new NonRetryableError("An earlier paid narration request was interrupted and may have been charged. Try again to repeat it.");
    }

    const id = randomUUID();
    try {
      reserveAiCall(db, { id, projectId, provider: "xai", model: SPEECH_MODEL, purpose, billing: "per_token", estimatedMicros: estimate });
    } catch (error) {
      if (error instanceof BudgetExceededError) throw new NonRetryableError(error.message);
      throw error;
    }
    const record = (values: Partial<typeof aiCalls.$inferInsert>) =>
      db.update(aiCalls).set({ ...values, completedAt: Date.now() }).where(eq(aiCalls.id, id)).run();
    try {
      const pcm = await xaiSpeech({ text, voice, speed, apiKey: secret }, fetcher);
      record({ status: "succeeded", actualMicros: estimate });
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(`${file}.part`, pcm);
      await rename(`${file}.part`, file);
      return pcm;
    } catch (error) {
      if (!(error instanceof SpeechError)) throw error;
      record(
        error.maybeBilled
          ? { status: "needs_review", error: error.message }
          : { status: "failed", reservedMicros: 0, actualMicros: 0, error: error.message },
      );
      throw new NonRetryableError(error.message);
    }
  }
}
