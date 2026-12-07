export interface Speech {
  samples: Float32Array;
  sampleRate: number;
}

export interface TtsEngine {
  /** Identifies the engine and model; part of the narration cache key. */
  readonly id: string;
  synthesize(text: string, voice: { id: string; speed: number }): Promise<Speech>;
}
