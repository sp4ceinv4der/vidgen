import type { SentenceTiming } from "../tts/narration.ts";

export const TRANSITION_SECONDS = 0.6;
const LEAD_SECONDS = 0.8;
const TAIL_SECONDS = 1.0;
const FINAL_TAIL_SECONDS = 2.5;

export interface SceneAudio {
  id: string;
  /** Measured from the audio file. */
  audioSeconds: number;
  sentences: SentenceTiming[];
  leadSeconds?: number;
}

export interface TimelineScene {
  id: string;
  /** All frame numbers are whole frames at the timeline's frame rate. */
  startFrame: number;
  frames: number;
  narrationFrame: number;
  /** Sentence start times in seconds from the start of this scene's clip. */
  cues: number[];
}

export interface Timeline {
  fps: number;
  transitionFrames: number;
  totalFrames: number;
  scenes: TimelineScene[];
}

/**
 * Adjacent clips overlap by one transition. Lead and tail are never shorter than that overlap,
 * so two narrations cannot play at once.
 */
export function buildTimeline(scenes: SceneAudio[], fps: number): Timeline {
  const toFrames = (seconds: number) => Math.ceil(seconds * fps - 1e-6);
  const transitionFrames = toFrames(TRANSITION_SECONDS);
  let startFrame = 0;

  const placed = scenes.map((scene, index): TimelineScene => {
    const lead = Math.max(transitionFrames, toFrames(scene.leadSeconds ?? LEAD_SECONDS));
    const tail = toFrames(index === scenes.length - 1 ? FINAL_TAIL_SECONDS : TAIL_SECONDS);
    const frames = lead + toFrames(scene.audioSeconds) + tail;
    const result = {
      id: scene.id,
      startFrame,
      frames,
      narrationFrame: startFrame + lead,
      cues: scene.sentences.map((s) => lead / fps + s.start),
    };
    startFrame += frames - transitionFrames;
    return result;
  });

  return { fps, transitionFrames, totalFrames: startFrame + transitionFrames, scenes: placed };
}

function timestamp(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

export function toSrt(timeline: Timeline, scenes: SceneAudio[]): string {
  let number = 0;
  return timeline.scenes
    .flatMap((placed, i) =>
      scenes[i]!.sentences.map((sentence) => {
        const offset = placed.narrationFrame / timeline.fps;
        return `${++number}\n${timestamp(offset + sentence.start)} --> ${timestamp(offset + sentence.end)}\n${sentence.text}\n`;
      }),
    )
    .join("\n");
}
