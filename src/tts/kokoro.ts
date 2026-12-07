import { env } from "@huggingface/transformers";
import { KokoroTTS, type GenerateOptions } from "kokoro-js";
import type { Speech, TtsEngine } from "./types.ts";

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
const DTYPES = ["fp32", "fp16", "q8", "q4", "q4f16"] as const;
type Dtype = (typeof DTYPES)[number];

/** Runs Kokoro on the CPU. The model is downloaded once into modelDir, then used offline. */
export class KokoroEngine implements TtsEngine {
  readonly id: string;
  private readonly dtype: Dtype;
  private readonly modelDir: string;
  private model?: Promise<KokoroTTS>;

  constructor(modelDir: string, dtype = process.env.DOCUMENTARY_TTS_DTYPE ?? "fp32") {
    if (!DTYPES.includes(dtype as Dtype)) throw new Error(`DOCUMENTARY_TTS_DTYPE must be one of ${DTYPES.join(", ")}`);
    this.modelDir = modelDir;
    this.dtype = dtype as Dtype;
    this.id = `kokoro-js:${MODEL}:${this.dtype}`;
  }

  async synthesize(text: string, voice: { id: string; speed: number }): Promise<Speech> {
    const model = await this.load();
    if (!Object.hasOwn(model.voices, voice.id)) {
      throw new Error(`Unknown Kokoro voice "${voice.id}". Available: ${Object.keys(model.voices).join(", ")}`);
    }
    const audio = await model.generate(text, { voice: voice.id as GenerateOptions["voice"], speed: voice.speed });
    return { samples: audio.audio as Float32Array, sampleRate: audio.sampling_rate };
  }

  private load(): Promise<KokoroTTS> {
    if (!this.model) {
      env.cacheDir = this.modelDir;
      this.model = KokoroTTS.from_pretrained(MODEL, { dtype: this.dtype, device: "cpu" }).catch((error) => {
        this.model = undefined;
        throw new Error(
          `Kokoro could not load (${error instanceof Error ? error.message : error}). ` +
            `The first run needs internet access to download the model into ${this.modelDir}. Run: npm run cli -- setup. ` +
            "If a download was cut off, delete that folder first.",
        );
      });
    }
    return this.model;
  }
}
