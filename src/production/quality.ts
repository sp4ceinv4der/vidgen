// The quality report made with every video. It points at problems for the owner to judge; it
// cannot see artefacts or inconsistent pictures, so the video still has to be watched.
import { runToolWithLog } from "../ffmpeg.ts";
import { production } from "./config.ts";
import type { Script } from "./script.ts";
import type { SceneAudio } from "./timeline.ts";

export interface Finding {
  level: "error" | "warning" | "note";
  area: "technical" | "visual" | "editorial";
  message: string;
}

export interface Measured {
  /** Integrated loudness in LUFS and true peak in dBTP. */
  loudness?: number;
  peak?: number;
}

/** Scenes with this tag show a text card because nothing better was found. */
export const STAND_IN_TAG = "stand-in";

const TARGET_LOUDNESS = -16;
/** Templates that need reading may stay up longer. */
const DETAILED = ["map", "bars", "timeline", "compare", "section"];
const GENERIC_OPENING = /^(welcome|hello|hi\b|in this (video|documentary)|today,? (we|i)|have you ever wondered)/i;
const LISTED = 12;

export async function measureSound(video: string, signal?: AbortSignal): Promise<Measured> {
  const { stderr } = await runToolWithLog(
    "ffmpeg",
    ["-hide_banner", "-nostats", "-i", video, "-vn", "-af", "loudnorm=print_format=json", "-f", "null", "-"],
    signal,
  );
  return parseLoudness(stderr);
}

export function parseLoudness(log: string): Measured {
  const read = (name: string) => {
    const value = Number(new RegExp(`"${name}"\\s*:\\s*"(-?[\\d.]+)"`).exec(log)?.[1]);
    return Number.isFinite(value) ? value : undefined;
  };
  return { loudness: read("input_i"), peak: read("input_tp") };
}

const list = (items: string[]) =>
  items.length > LISTED ? `${items.slice(0, LISTED).join(", ")} and ${items.length - LISTED} more` : items.join(", ");

export function reviewProduction(
  script: Script,
  audio: Pick<SceneAudio, "audioSeconds">[],
  output: { width: number; height: number; fps: number },
  measured: Measured,
): Finding[] {
  const findings: Finding[] = [];
  const add = (level: Finding["level"], area: Finding["area"], message: string) => findings.push({ level, area, message });

  if (output.width < 1920 || output.height < 1080 || output.fps < 30) {
    add("note", "technical", `A preview at ${output.width}x${output.height}, ${output.fps} fps. Publish at 1920x1080, 30 fps or more.`);
  }
  const { loudness, peak } = measured;
  if (loudness === undefined || peak === undefined) add("warning", "technical", "The sound level could not be measured.");
  else {
    if (Math.abs(loudness - TARGET_LOUDNESS) > 1.5) {
      add("warning", "technical", `Loudness is ${loudness.toFixed(1)} LUFS; the target is ${TARGET_LOUDNESS}.`);
    }
    if (peak > -0.5) add(peak > 0 ? "error" : "warning", "technical", `The sound peaks at ${peak.toFixed(1)} dB and may clip.`);
  }

  const { min, max } = production.sceneSeconds;
  const long = script.scenes.flatMap((scene, i) => {
    const limit = DETAILED.includes(scene.visual.template) ? max * 1.8 : max + 2;
    return audio[i]!.audioSeconds > limit ? [`${scene.id} (${Math.round(audio[i]!.audioSeconds)}s)`] : [];
  });
  if (long.length) add("warning", "visual", `Scenes much longer than ${min} to ${max} seconds: ${list(long)}.`);

  const standIns = script.scenes.filter((s) => s.tags.includes(STAND_IN_TAG)).map((s) => s.id);
  if (standIns.length) add("warning", "visual", `Text cards standing in for missing footage: ${list(standIns)}.`);

  const repeated = script.scenes.flatMap((scene, i) => {
    const template = scene.visual.template;
    const third = template !== "clip" && script.scenes[i - 1]?.visual.template === template && script.scenes[i - 2]?.visual.template === template;
    return third ? [scene.id] : [];
  });
  if (repeated.length) add("warning", "visual", `The same animation three times running, ending at: ${list(repeated)}.`);

  if (script.unverified.length) {
    add("warning", "editorial", `${script.unverified.length} claims are not verified:`);
    for (const claim of script.unverified.slice(0, LISTED)) add("warning", "editorial", claim);
  }

  const words = script.scenes.reduce((sum, s) => sum + s.narration.join(" ").split(/\s+/).length, 0);
  const seconds = audio.reduce((sum, a) => sum + a.audioSeconds, 0);
  const pace = Math.round((words / seconds) * 60);
  const { wordsPerMinute } = production;
  if (pace < wordsPerMinute.min || pace > wordsPerMinute.max) {
    add("note", "editorial", `Narration runs at ${pace} words a minute; the target is ${wordsPerMinute.min} to ${wordsPerMinute.max}.`);
  }

  const sentences = script.scenes.flatMap((s) => s.narration);
  const twice = sentences.filter((s, i) => s.length > 30 && sentences.indexOf(s) !== i);
  if (twice.length) add("warning", "editorial", `A sentence is said twice: "${twice[0]}"`);
  if (GENERIC_OPENING.test(sentences[0] ?? "")) add("warning", "editorial", `Generic opening: "${sentences[0]}"`);

  return findings;
}
