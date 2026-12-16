// The quality report made with every video. It points at problems for the owner to judge; it
// cannot see artefacts or inconsistent pictures, so the video still has to be watched.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ffmpegPath, runToolWithLog } from "../ffmpeg.ts";
import { overlap, stems } from "../words.ts";
import { production } from "./config.ts";
import type { Script } from "./script.ts";
import type { SceneAudio, Timeline } from "./timeline.ts";
import { FILM_LIMITS, WORD_CARDS } from "./variety.ts";

const exec = promisify(execFile);

export interface Finding {
  level: "error" | "warning" | "note";
  area: "technical" | "visual" | "editorial";
  message: string;
}

export interface Measured {
  /** Integrated loudness in LUFS and true peak in dBTP. */
  loudness?: number;
  peak?: number;
  /** Pairs of footage scenes whose pictures look nearly the same in the finished video. */
  lookalikes?: [string, string][];
}

/** Scenes that show footage or photographs, where a repeat is noticed. */
const PICTURES = ["clip", "photo"];
/** Mean colour difference (0 to 1) of two small frames below which they are the same shot. */
export const LOOKALIKE = 0.05;
/**
 * Share of description words two clips have in common at which they show the same kind of
 * picture (another close-up of network cables). Unrelated clips of one documentary share at most
 * about a third, from the vocabulary of the topic.
 */
export const SAME_SUBJECT = 0.4;
const GRID = { width: 16, height: 9 };

/** One frame as a 16 by 9 grid of colours: what a viewer takes in at a glance. */
async function signature(video: string, seconds: number, signal?: AbortSignal): Promise<Buffer> {
  const { stdout } = await exec(
    ffmpegPath("ffmpeg"),
    ["-v", "error", "-ss", seconds.toFixed(2), "-i", video, "-frames:v", "1", "-vf", `scale=${GRID.width}:${GRID.height}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
    { signal, encoding: "buffer", maxBuffer: 1024 * 1024, timeout: 60_000 },
  );
  return stdout;
}

/** Mean absolute difference of two signatures, from 0 (the same) to 1. */
export function difference(a: Buffer, b: Buffer): number {
  if (a.length !== b.length || !a.length) return 1;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / a.length / 255;
}

/**
 * Looks at the finished video the way a viewer does: a frame from the middle of every footage
 * scene, compared with every other. Two that are nearly the same picture are a repeat, even when
 * they came from different files.
 */
export async function findLookalikes(video: string, timeline: Timeline, script: Script, signal?: AbortSignal): Promise<[string, string][]> {
  const shots: { id: string; frame: Buffer }[] = [];
  for (const scene of timeline.scenes) {
    const planned = script.scenes.find((s) => s.id === scene.id);
    if (!planned || !PICTURES.includes(planned.visual.template)) continue;
    const frame = await signature(video, (scene.startFrame + scene.frames * 0.6) / timeline.fps, signal);
    if (frame.length) shots.push({ id: scene.id, frame });
  }
  const pairs: [string, string][] = [];
  for (let i = 0; i < shots.length; i++) {
    for (let j = i + 1; j < shots.length; j++) {
      if (difference(shots[i]!.frame, shots[j]!.frame) < LOOKALIKE) pairs.push([shots[i]!.id, shots[j]!.id]);
    }
  }
  return pairs;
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

/** Every library picture a visual shows, by reference. */
function picturesOf(visual: Script["scenes"][number]["visual"]): string[] {
  const v = visual as Record<string, unknown> & { slides?: { image: { file: string } }[] };
  return [
    // A map or chart also has a "source", but it is the footnote naming where its figures come from.
    // One clip carried on from a later point over the next scene is one shot, not a repeat.
    ...(visual.template === "clip" ? [`${visual.source}@${visual.start}`] : []),
    ...(v.slides ?? []).map((s) => s.image.file),
    ...(["picture", "image"] as const).flatMap((key) => {
      const file = (v[key] as { file?: string } | undefined)?.file;
      return file ? [file] : [];
    }),
  ];
}

export function reviewProduction(
  script: Script,
  audio: Pick<SceneAudio, "audioSeconds">[],
  output: { width: number; height: number; fps: number },
  measured: Measured,
  /** What each footage scene's clip shows, from its library description, by scene. */
  described: Map<string, string> = new Map(),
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

  // Cut-out scenes are played by photographs; a drawn puppet among them looks like a children's book.
  const drawn = script.scenes.filter((s) => s.visual.template === "stopmotion" && (s.visual.actors.some((a) => a.kind !== "picture" && a.kind !== "placard") || (s.visual.crowd && !s.visual.crowd.pictures.length)));
  if (drawn.length) add("warning", "visual", `Drawn figures instead of photo cut-outs: ${list(drawn.map((s) => s.id))}. Cast more cut-outs or show something else.`);

  const standIns = script.scenes.filter((s) => s.tags.includes(STAND_IN_TAG)).map((s) => s.id);
  if (standIns.length) add("warning", "visual", `Text cards standing in for missing footage: ${list(standIns)}.`);

  const counts = new Map<string, number>();
  const headlines = new Map<string, string[]>();
  const truncated: string[] = [];
  for (const { id, visual } of script.scenes) {
    counts.set(visual.template, (counts.get(visual.template) ?? 0) + 1);
    // Casting can change the background while leaving the same sentence on two cards.
    if (visual.template === "kinetic") {
      const key = visual.lines.map((l) => l.text).join(" ").toLowerCase().replace(/\s+/g, " ").trim();
      headlines.set(key, [...(headlines.get(key) ?? []), id]);
    }
    if (visual.template === "clip" && visual.overlay?.template === "stat" && /(?:…|\.\.\.)\s*$/.test(visual.overlay.figure)) {
      truncated.push(id);
    }
  }
  const over = Object.entries(FILM_LIMITS).flatMap(([name, limit]) => {
    const count = counts.get(name) ?? 0;
    return count > limit ? [`${name} (${count}, target at most ${limit})`] : [];
  });
  if (over.length) add("warning", "visual", `The final scene plan exceeds the film limits for ${list(over)}.`);
  const duplicates = [...headlines.values()].filter((ids) => ids.length > 1).map((ids) => ids.join(" and "));
  if (duplicates.length) add("warning", "visual", `Repeated card wording in ${list(duplicates)}. Check the narration before merging.`);
  if (truncated.length) add("warning", "visual", `Check the incomplete figure on footage in ${list(truncated)}.`);

  const repeated = script.scenes.flatMap((scene, i) => {
    const template = scene.visual.template;
    const third = template !== "clip" && script.scenes[i - 1]?.visual.template === template && script.scenes[i - 2]?.visual.template === template;
    return third ? [scene.id] : [];
  });
  if (repeated.length) add("warning", "visual", `The same animation three times running, ending at: ${list(repeated)}.`);

  // Words alone on screen, scene after scene, read as a slideshow. A card with a photograph on it
  // is not words alone.
  let run = 0;
  const wordy = script.scenes.flatMap((scene) => {
    const alone = WORD_CARDS.includes(scene.visual.template) && !picturesOf(scene.visual).length;
    run = alone ? run + 1 : 0;
    return run === 3 ? [scene.id] : [];
  });
  if (wordy.length) add("warning", "visual", `Three or more text cards running, the third at: ${list(wordy)}. Put a photograph, footage or a map between them.`);

  // A picture is shown once. A still of footage on a card is the one planned exception.
  const owners = new Map<string, string[]>();
  for (const scene of script.scenes) {
    const own = scene.visual.template === "kinetic" || scene.visual.template === "outro" ? [] : picturesOf(scene.visual);
    for (const file of new Set(own)) owners.set(file, [...(owners.get(file) ?? []), scene.id]);
  }
  const twiceShown = [...owners.values()].filter((ids) => ids.length > 1).map((ids) => ids.join(" and "));
  if (twiceShown.length) add("warning", "visual", `The same picture in more than one scene: ${list(twiceShown)}.`);
  const cardPictures = new Map<string, string[]>();
  for (const scene of script.scenes) {
    if (scene.visual.template !== "kinetic" && scene.visual.template !== "outro") continue;
    for (const file of picturesOf(scene.visual)) cardPictures.set(file, [...(cardPictures.get(file) ?? []), scene.id]);
  }
  const twiceOnCards = [...cardPictures.values()].filter((ids) => ids.length > 1).map((ids) => ids.join(" and "));
  if (twiceOnCards.length) add("warning", "visual", `The same picture on more than one card: ${list(twiceOnCards)}.`);

  // Different files of the same kind of shot: the viewer sees a repeat all the same.
  const subjects = [...described].map(([id, text]) => ({ id, words: stems(text) }));
  const alike: string[] = [];
  for (let i = 0; i < subjects.length; i++) {
    for (let j = i + 1; j < subjects.length; j++) {
      // The same file is either one shot carried on, or a repeat the check above reports.
      if (described.get(subjects[i]!.id) === described.get(subjects[j]!.id)) continue;
      if (overlap(subjects[i]!.words, subjects[j]!.words) >= SAME_SUBJECT) alike.push(`${subjects[i]!.id} and ${subjects[j]!.id}`);
    }
  }
  if (alike.length) add("warning", "visual", `Footage of the same kind of shot: ${list(alike)}. Replace one of each pair.`);
  if (measured.lookalikes?.length) {
    add("warning", "visual", `Scenes that look nearly the same on screen: ${list(measured.lookalikes.map(([a, b]) => `${a} and ${b}`))}.`);
  }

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
