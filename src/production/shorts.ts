// Vertical Shorts cut from a finished video, each pointing back to it. A Short is one or more runs
// of whole sentences that make sense without the rest of the video. What decides whether a Short
// is watched (docs/DESIGN_SYSTEM.md applies): a claim on screen from the first frame, short bold
// captions in time with the voice, no dead air, and an ending that loops instead of a frozen card.
// Moments are chosen by rules, not by a model, so the step is free and runs with every
// production; the owner can instead name the parts, the hook and the title.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runTool } from "../ffmpeg.ts";
import { projectRelativePath, toAbsolute } from "../paths.ts";
import { fontFaces } from "../render/page.ts";
import { launchBrowser } from "../render/renderer.ts";
import { probe } from "./compose.ts";
import { creditLines, disclosureLine } from "./publish.ts";
import type { Script } from "./script.ts";
import type { SceneAudio, Timeline } from "./timeline.ts";

/** Bump when the look or the choice of moments changes, so Shorts are made again. */
export const SHORTS_VERSION = 8;

export const SIZE = { width: 1080, height: 1920 };
/**
 * The 16:9 picture as a card with rounded corners; above it the hook, below it the captions,
 * centred and clear of YouTube's own buttons on the right and its title at the bottom.
 */
const CARD_WIDTH = 1048;
/** Of the picture's width, the card shows the middle; templates keep text 5% from the edges. */
const CARD_KEEP = 0.94;
const CARD = {
  x: (1080 - CARD_WIDTH) / 2,
  top: 470,
  width: CARD_WIDTH,
  height: Math.round(CARD_WIDTH / ((16 / 9) * CARD_KEEP) / 2) * 2,
  radius: 26,
};
const CARD_BOTTOM = CARD.top + CARD.height;
const CAPTION = { top: CARD_BOTTOM + 44, height: 240, left: 120, width: 840 };
/** The label sits on the card's lower edge, half on it, so it never hides the picture. */
const CTA = { top: CARD_BOTTOM - 48, height: 96 };
/**
 * Timed overlays fade in while rising this far, in pixels over seconds. The fade's first
 * moments are cut off, so a caption replacing another never leaves an empty frame between them.
 */
const ENTER = { rise: 14, seconds: 0.16, skip: 0.06 };
/** The label that sends viewers to the full documentary, over the last seconds. */
export const CTA_SECONDS = 3;
/** YouTube's limit for a Short. */
export const MAX_SHORT_SECONDS = 180;
const LEAD_IN = 0.2;
const LEAD_OUT = 0.35;

export interface ShortSettings {
  count: number;
  minSeconds: number;
  maxSeconds: number;
}

/** A sentence of the finished video, in seconds from its start. */
export interface Spoken {
  text: string;
  start: number;
  end: number;
  scene: number;
  firstInScene: boolean;
  lastInScene: boolean;
  firstInChapter: boolean;
  /** Measured silences inside the sentence, in seconds of the finished video. */
  pauses?: number[];
}

/** A run of sentences: indices of the first and last, and the cut in seconds of the video. */
export interface Part {
  first: number;
  last: number;
  start: number;
  end: number;
}

export interface Moment extends Part {
  score: number;
}

/** What the owner chose for one Short: parts as times of the video, and its words. */
export interface OwnerShort {
  parts: TimeRange[];
  hook?: string;
  title?: string;
  hashtags?: string[];
}

/** A time range of the finished video, in seconds; the end is optional. */
export interface TimeRange {
  start: number;
  end?: number;
}

/** "2:44", "1:02:03.5" or "95" as seconds. */
export function clockTime(text: string): number {
  const pieces = text.trim().split(":").map((p) => (p === "" ? NaN : Number(p)));
  if (pieces.some((p) => !Number.isFinite(p) || p < 0)) throw new Error(`Not a time: ${text}`);
  return pieces.reduce((total, p) => total * 60 + p, 0);
}

/** "5:56-6:21" or "5:56". */
export function clockRange(text: string): TimeRange {
  const [start, end, extra] = text.split("-");
  if (extra !== undefined) throw new Error(`Not a time range: ${text}`);
  return { start: clockTime(start!), ...(end === undefined ? {} : { end: clockTime(end) }) };
}

// ---- Where sentences and words fall -------------------------------------------------------

/**
 * Silences of at least 80 ms inside each sentence of a 16-bit mono WAV, as written by
 * tts/narration.ts. Commas usually fall in them, so captions can change exactly there.
 */
export function findPauses(wav: Buffer, from: number, to: number): number[] {
  const rate = wav.readUInt32LE(24);
  const samples = Math.min(wav.readUInt32LE(40), wav.length - 44) / 2;
  const window = Math.round(rate / 100); // 10 ms
  const first = Math.max(0, Math.floor((from * rate) / window));
  const last = Math.min(Math.floor(samples / window), Math.ceil((to * rate) / window));
  const levels: number[] = [];
  for (let w = first; w < last; w++) {
    let sum = 0;
    for (let i = 0; i < window; i++) {
      const value = wav.readInt16LE(44 + (w * window + i) * 2) / 32768;
      sum += value * value;
    }
    levels.push(Math.sqrt(sum / window));
  }
  const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.9)] ?? 0;
  const quiet = loud * 0.12;
  const pauses: number[] = [];
  let run = -1;
  for (let i = 0; i <= levels.length; i++) {
    const silent = i < levels.length && levels[i]! < quiet;
    if (silent && run < 0) run = i;
    if (!silent && run >= 0) {
      // Not the edges: the sentence's own start and end are already known.
      if (i - run >= 8 && run > 10 && i < levels.length - 10) pauses.push(((first + (run + i) / 2) * window) / rate);
      run = -1;
    }
  }
  return pauses;
}

export function spokenSentences(
  script: Script,
  timeline: Timeline,
  audio: SceneAudio[],
  narration: (Buffer | undefined)[] = [],
): Spoken[] {
  return timeline.scenes.flatMap((placed, i) => {
    const offset = placed.narrationFrame / timeline.fps;
    const scene = script.scenes[i]!;
    const newChapter = Boolean(scene.chapter) && scene.chapter !== script.scenes[i - 1]?.chapter;
    const sentences = audio[i]!.sentences;
    const wav = narration[i];
    return sentences.map((s, k) => ({
      text: s.text.trim(),
      start: offset + s.start,
      end: offset + s.end,
      scene: i,
      firstInScene: k === 0,
      lastInScene: k === sentences.length - 1,
      firstInChapter: newChapter && k === 0,
      ...(wav ? { pauses: findPauses(wav, s.start, s.end).map((p) => offset + p) } : {}),
    }));
  });
}

/** Roughly how long a word takes to say, in syllables; figures are read out in full. */
function syllables(word: string): number {
  const digits = (word.match(/\d/g) ?? []).length;
  const vowels = (word.replace(/\d/g, "").match(/[aeiouyà-ÿ]+/gi) ?? []).length;
  return Math.max(1, vowels + digits * 1.3 + (word.includes("%") ? 2 : 0));
}

const BREAK_AFTER = /[,;:.!?—–)]$/;
// A caption that ends on one of these reads as cut off ("Websites across the"); it moves on.
const LEANS_FORWARD = /^(a|an|the|of|to|in|on|at|by|for|with|from|into|onto|and|or|but|nor|as|than|its|their|his|her|our|your|my|this|these|those|every|each|no)$/i;

export interface Chunk {
  text: string;
  start: number;
  end: number;
}

/**
 * A sentence as captions of a few words. The sentence's start and end are measured; within it,
 * time follows syllables and the pauses after punctuation, and a break after punctuation moves to
 * the silence measured nearest to it.
 */
export function captionChunks(sentence: Spoken, maxWords = 4, maxCharacters = 22): Chunk[] {
  const words = sentence.text.split(/\s+/).filter(Boolean);
  const groups: string[][] = [[]];
  for (const [i, word] of words.entries()) {
    const group = groups.at(-1)!;
    group.push(word);
    const length = group.join(" ").length;
    const next = words[i + 1];
    const full = group.length >= maxWords || (next !== undefined && length + next.length + 1 > maxCharacters);
    if (next === undefined || !(BREAK_AFTER.test(word) || full)) continue;
    if (!BREAK_AFTER.test(word) && group.length > 1 && LEANS_FORWARD.test(word)) groups.push([group.pop()!]);
    else groups.push([]);
  }
  // A lone short word at the end reads badly; it joins the group before.
  if (groups.length > 1 && groups.at(-1)!.length === 1 && groups.at(-1)![0]!.length <= 6) {
    groups.at(-2)!.push(...groups.pop()!);
  }
  const weight = (word: string, last: boolean) =>
    syllables(word) + (!last && /[,;:—–]$/.test(word) ? 1.2 : 0) + (!last && /[.!?]$/.test(word) ? 1.6 : 0);
  const weights = groups.map((g, gi) => g.reduce((sum, w, wi) => sum + weight(w, gi === groups.length - 1 && wi === g.length - 1), 0));
  const total = weights.reduce((a, b) => a + b, 0);
  const span = sentence.end - sentence.start;
  let at = sentence.start;
  const chunks = groups.map((g, i) => {
    const start = at;
    at += (span * weights[i]!) / total;
    return { text: g.join(" "), start, end: at };
  });
  for (let i = 0; i < chunks.length - 1; i++) {
    if (!BREAK_AFTER.test(groups[i]!.at(-1)!)) continue;
    const boundary = chunks[i]!.end;
    const nearest = (sentence.pauses ?? []).reduce<number | undefined>(
      (best, p) => (Math.abs(p - boundary) <= 0.6 && (best === undefined || Math.abs(p - boundary) < Math.abs(best - boundary)) ? p : best),
      undefined,
    );
    if (nearest !== undefined && nearest > chunks[i]!.start + 0.15 && nearest < chunks[i + 1]!.end - 0.15) {
      chunks[i]!.end = nearest;
      chunks[i + 1]!.start = nearest;
    }
  }
  return chunks;
}

// ---- Choosing moments ---------------------------------------------------------------------

// A sentence that leans on what came before cannot open a Short.
const LEANS_BACK = /^(it|its|it's|they|their|them|this|that|these|those|which|who|he|she|his|her|such|both|neither|the same)\b/i;
// Connectives work, but a fresh start is better.
const CONNECTIVE = /^(and|but|so|or|yet|then|now|still|also|instead|meanwhile|even so|in other words|next|again)\b/i;
// Sentences that point at another part of the video.
const POINTS_ELSEWHERE = /\b(earlier|we saw|we heard|we found|we have seen|later|next, we|as we|in this video|this documentary)\b/i;
const FIGURE = /\d|\b(percent|million|billion|thousand|hundred|january|february|march|april|may|june|july|august|september|october|november|december)\b/i;

function openingScore(sentence: Spoken, index: number): number | undefined {
  const words = sentence.text.split(/\s+/).length;
  if (LEANS_BACK.test(sentence.text)) return undefined;
  let score = 0;
  if (index === 0) score += 4; // the cold open is written as a hook
  if (FIGURE.test(sentence.text)) score += 3;
  // Mid-scene, a sentence usually answers the one before it.
  score += sentence.firstInScene ? 2 : -1;
  if (sentence.firstInChapter) score += 1;
  if (CONNECTIVE.test(sentence.text)) score -= 2;
  if (sentence.text.endsWith("?")) score -= 1;
  if (words < 4) score -= 1;
  return score;
}

/** Where a cut can start and end without catching a neighbouring sentence. */
function bounds(sentences: Spoken[], first: number, last: number): { start: number; end: number } {
  const before = sentences[first - 1];
  const after = sentences[last + 1];
  const start = Math.max(0, before ? (before.end + sentences[first]!.start) / 2 : 0, sentences[first]!.start - LEAD_IN);
  const end = Math.min(after ? (sentences[last]!.end + after.start) / 2 : Infinity, sentences[last]!.end + LEAD_OUT);
  return { start, end };
}

/** The sentence spoken at, or next after, a time of the finished video. */
export function sentenceAt(sentences: Spoken[], seconds: number): number {
  const index = sentences.findIndex((s) => s.end > seconds);
  if (index < 0) throw new Error(`Nothing is said after ${seconds}s`);
  return index;
}

/** The last sentence that begins before a time of the finished video. */
export function sentenceBefore(sentences: Spoken[], seconds: number): number {
  return sentences.findLastIndex((s) => s.start < seconds);
}

/** Sentences the owner chose: the first, and the last when they chose where it ends. */
export interface Chosen {
  first: number;
  last?: number;
}

/**
 * The best non-overlapping moments, best first. With moments the owner chose, one opens at each
 * of them, ending where they said or where the rules prefer.
 */
export function pickMoments(sentences: Spoken[], settings: ShortSettings, chosenByOwner?: Chosen[]): Moment[] {
  if (chosenByOwner?.some((c) => c.last !== undefined)) {
    return chosenByOwner.flatMap(({ first, last }) => {
      if (last === undefined) return pickMoments(sentences, settings, [{ first }]);
      if (last < first) throw new Error(`"${sentences[first]!.text}" comes after the end chosen for it`);
      return [{ first, last, ...bounds(sentences, first, last), score: 0 }];
    });
  }
  const starts = chosenByOwner?.map((c) => c.first);
  const candidates: Moment[] = [];
  for (let first = 0; first < sentences.length; first++) {
    if (starts && !starts.includes(first)) continue;
    const opening = starts ? 0 : openingScore(sentences[first]!, first);
    if (opening === undefined) continue;
    let best: Moment | undefined;
    for (let last = first; last < sentences.length; last++) {
      // "As we saw earlier" makes no sense on its own, so a Short stops before it.
      if (!starts && POINTS_ELSEWHERE.test(sentences[last]!.text)) break;
      const { start, end } = bounds(sentences, first, last);
      const seconds = end - start;
      if (seconds > settings.maxSeconds) break;
      if (seconds < settings.minSeconds) continue;
      let score = opening;
      if (sentences[last]!.lastInScene) score += 1;
      // Shorter Shorts are watched to the end more often.
      if (seconds <= 40) score += 1;
      // Prefer the longer of equally good endings: more of the story.
      if (!best || score >= best.score) best = { first, last, start, end, score };
    }
    if (best) candidates.push(best);
  }
  if (starts) return starts.flatMap((first) => candidates.filter((c) => c.first === first));
  candidates.sort((a, b) => b.score - a.score || a.start - b.start);
  const chosen: Moment[] = [];
  for (const moment of candidates) {
    if (chosen.length >= settings.count) break;
    if (chosen.some((c) => moment.first <= c.last && c.first <= moment.last)) continue;
    chosen.push(moment);
  }
  return chosen;
}

/** The owner's parts as runs of sentences; a part without an end ends where the rules prefer. */
export function resolveParts(sentences: Spoken[], settings: ShortSettings, ranges: TimeRange[]): Part[] {
  const parts = ranges.map(({ start, end }) => {
    const first = sentenceAt(sentences, start);
    if (end === undefined) {
      const [moment] = pickMoments(sentences, settings, [{ first }]);
      if (!moment) throw new Error(`No Short of ${settings.minSeconds} to ${settings.maxSeconds}s fits from "${sentences[first]!.text}"`);
      return moment;
    }
    const last = sentenceBefore(sentences, end);
    if (last < first) throw new Error(`Nothing is said between ${start}s and ${end}s`);
    return { first, last, ...bounds(sentences, first, last) };
  });
  for (let i = 1; i < parts.length; i++) {
    if (parts[i]!.first <= parts[i - 1]!.last) throw new Error("The parts of a Short must follow one another without overlapping");
  }
  return parts;
}

// ---- The file -----------------------------------------------------------------------------

export interface Overlay {
  file: string;
  /** Where its top-left corner goes. */
  y: number;
  /** Shown from..to, in seconds of the Short, entering with a short fade and rise; always when absent. */
  from?: number;
  to?: number;
}

const partSeconds = (parts: Pick<Part, "start" | "end">[]) => parts.reduce((sum, p) => sum + p.end - p.start, 0);

/**
 * Cuts the parts from the finished video, joins them, and lays the picture out upright: a blurred
 * copy under a drawn backdrop, the picture as a card cut to the mask's shape, then the overlays.
 * Each part is its own input, so seeking stays fast however late in the video it is.
 */
export function shortArgs(
  input: { video: string; parts: Pick<Part, "start" | "end">[]; fps: number; backdrop: string; mask: string; overlays: Overlay[] },
  destination: string,
): string[] {
  const { video, parts, fps, backdrop, mask, overlays } = input;
  const total = partSeconds(parts);
  const { width: W, height: H } = SIZE;
  const n = parts.length;
  const timed = (o: Overlay) => o.from !== undefined;
  const filters = [
    ...parts.flatMap((p, i) => {
      const seconds = p.end - p.start;
      // Tiny fades where parts meet, so a join never clicks.
      const fadeIn = i === 0 ? 0.08 : 0.03;
      const fadeOut = i === n - 1 ? 0.25 : 0.03;
      return [
        `[${i}:v]fps=${fps},setpts=PTS-STARTPTS[pv${i}]`,
        `[${i}:a]asetpts=PTS-STARTPTS,afade=t=in:d=${fadeIn},afade=t=out:st=${(seconds - fadeOut).toFixed(3)}:d=${fadeOut}[pa${i}]`,
      ];
    }),
    `${parts.map((_, i) => `[pv${i}][pa${i}]`).join("")}concat=n=${n}:v=1:a=1[cv][s]`,
    "[cv]split[a][b]",
    // Blurred small and scaled up smoothly: fast, hides compression, and leaves no blocks.
    `[a]scale=${W / 8}:${H / 8}:force_original_aspect_ratio=increase,crop=${W / 8}:${H / 8},gblur=sigma=5,` +
      `scale=${W}:${H}:flags=bicubic,eq=brightness=-0.06:saturation=1.2[blur]`,
    `[blur][${n}:v]overlay=0:0[bg]`,
    `[${n + 1}:v]format=gray[mask]`,
    `[b]crop=iw*${CARD_KEEP}:ih,scale=${CARD.width}:${CARD.height},format=yuva420p[card0]`,
    `[card0][mask]alphamerge[card]`,
    `[bg][card]overlay=${CARD.x}:${CARD.top}[v0]`,
    ...overlays.flatMap((o, i) => {
      const source = `${n + 2 + i}:v`;
      if (!timed(o)) return [`[v${i}][${source}]overlay=0:${o.y}[v${i + 1}]`];
      const from = o.from!.toFixed(3);
      const to = (o.to ?? total).toFixed(3);
      return [
        `[${source}]format=rgba,fade=t=in:st=0:d=${ENTER.seconds}:alpha=1,trim=start=${ENTER.skip},` +
          `setpts=PTS-STARTPTS+${from}/TB[o${i}]`,
        `[v${i}][o${i}]overlay=x=0:y='${o.y}+${ENTER.rise}*max(0,1-(t-${from})/${(ENTER.seconds - ENTER.skip).toFixed(3)})':eof_action=pass:enable='lt(t,${to})'[v${i + 1}]`,
      ];
    }),
    `[v${overlays.length}]format=yuv420p[v]`,
  ];
  return [
    "-y", "-v", "error",
    // Scene segments differ in small picture details (chroma position). FFmpeg would rebuild the
    // filters where they change, dropping the stills already read, so the overlays would vanish.
    ...parts.flatMap((p) => ["-reinit_filter", "0", "-ss", p.start.toFixed(3), "-t", (p.end - p.start).toFixed(3), "-i", video]),
    "-i", backdrop,
    "-i", mask,
    // A timed overlay is a still repeated only while it shows, so it can fade in. It runs a little
    // long and is cut off on time, so no frame falls between it and the next.
    ...overlays.flatMap((o) => {
      if (!timed(o)) return ["-i", o.file];
      const seconds = Math.max(1 / fps, (o.to ?? total) - o.from!) + ENTER.skip + 0.1;
      return ["-loop", "1", "-framerate", String(fps), "-t", seconds.toFixed(3), "-i", o.file];
    }),
    "-filter_complex", filters.join(";"),
    "-map", "[v]", "-map", "[s]",
    "-t", total.toFixed(3), "-r", String(fps),
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
    "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
    "-movflags", "+faststart",
    "-f", "mp4", destination,
  ];
}

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The default hook: the chapter the moment opens in, else its scene's title. */
export function headline(script: Script, sentences: Spoken[], part: Part): string {
  const scene = script.scenes[sentences[part.first]!.scene]!;
  return (scene.chapter ?? scene.title).trim();
}

/** The default upload title: the opening sentence when it fits YouTube's 100 characters. */
export function shortTitle(opening: string, fallback: string): string {
  const text = opening.trim();
  return text.length <= 100 ? text : fallback.slice(0, 100);
}

/** #Shorts first, then the subject's own, without repeats; YouTube shows the first three. */
export function hashtagLine(hashtags: string[]): string {
  const tags = ["#Shorts", ...hashtags]
    .map((h) => `#${h.replace(/[^\p{L}\p{N}_]/gu, "")}`)
    .filter((h, i, all) => h.length > 1 && all.findIndex((x) => x.toLowerCase() === h.toLowerCase()) === i);
  return tags.slice(0, 6).join(" ");
}

export function describeShort(script: Pick<Script, "music">, scenes: Script["scenes"], title: string, hashtags: string[] = []): string {
  const credits = creditLines(scenes, script.music);
  return [
    title,
    "The full documentary is linked above, and on the channel.",
    credits.length > 0 && `Footage, images and music\n${credits.map((c) => `- ${c}`).join("\n")}`,
    disclosureLine(scenes),
    hashtagLine(hashtags),
  ]
    .filter(Boolean)
    .join("\n\n") + "\n";
}

// One dark, calm frame whatever the picture: the night tone of the design system, the picture as a
// card, bold white captions with figures in the accent colour (docs/DESIGN_SYSTEM.md, Colour).
const NIGHT = "15,21,30";
const STYLE = `
  body{margin:0;width:${SIZE.width}px;overflow:hidden;background:transparent;font-family:Inter;color:#fff}
  .box{position:absolute;display:flex;align-items:center;justify-content:center;text-align:center}
  .box>div{max-width:100%}
  .backdrop{position:absolute;inset:0;background:
    radial-gradient(120% 70% at 50% 45%, rgba(${NIGHT},0.35) 0%, rgba(${NIGHT},0.8) 100%),
    linear-gradient(180deg, rgba(${NIGHT},0.88) 0%, rgba(${NIGHT},0.45) 30%, rgba(${NIGHT},0.5) 62%, rgba(${NIGHT},0.92) 100%)}
  .card{position:absolute;left:${CARD.x}px;top:${CARD.top}px;width:${CARD.width}px;height:${CARD.height}px;
    border-radius:${CARD.radius}px}
  .shadow{background:rgb(${NIGHT});box-shadow:0 34px 90px rgba(0,0,0,0.6),0 8px 24px rgba(0,0,0,0.4)}
  .rim{box-shadow:inset 0 0 0 2px rgba(255,255,255,0.13)}
  .mask{left:0;top:0;background:#fff}
  .head{left:80px;right:80px;top:150px;height:${CARD.top - 186}px;font-weight:900;text-transform:uppercase;line-height:1;
    letter-spacing:-0.02em;font-size:90px;text-wrap:balance;text-shadow:0 4px 28px rgba(0,0,0,0.55)}
  .head em{font-style:normal;color:#f5c33b}
  .cap{left:${CAPTION.left}px;width:${CAPTION.width}px;top:0;height:${CAPTION.height}px;font-weight:900;font-size:66px;
    line-height:1.1;letter-spacing:-0.015em;text-wrap:balance;
    text-shadow:0 2px 3px rgba(0,0,0,0.55),0 6px 26px rgba(0,0,0,0.55)}
  .cap b{font-weight:900;color:#f5c33b}
  .cta{left:0;right:0;top:0;height:${CTA.height}px}
  .cta div{display:flex;align-items:center;gap:16px;background:#f5c33b;color:#17181c;font-weight:900;font-size:29px;
    letter-spacing:0.06em;padding:17px 32px;border-radius:60px;white-space:nowrap;
    box-shadow:0 10px 32px rgba(0,0,0,0.5),0 2px 6px rgba(0,0,0,0.3)}
  .cta svg{width:22px;height:22px;flex:none}`;

interface Drawn {
  file: string;
  html: string;
  /** The strip of the frame drawn, so captions do not blend a whole frame each. */
  y: number;
  height: number;
  /** Narrower than the frame, from its left edge. */
  width?: number;
  /** Drawn on black rather than transparent. */
  opaque?: boolean;
}

/** Draws each overlay as a PNG strip, transparent unless opaque, shrinking text until it fits its box. */
async function drawOverlays(items: Drawn[]): Promise<void> {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: SIZE.width, height: SIZE.height } });
    await page.route("**/*", (route) => route.abort());
    for (const { file, html, height, width, opaque } of items) {
      const body = opaque ? "<style>body{background:#000}</style>" : "";
      await page.setContent(`<!doctype html><meta charset="utf-8"><style>${fontFaces()}${STYLE}</style>${body}${html}`);
      await page.evaluate("document.fonts.ready");
      await page.evaluate(`{
        for (const box of document.querySelectorAll(".box")) {
          const inner = box.firstElementChild;
          for (let i = 0; i < 60 && (inner.scrollWidth > box.clientWidth || inner.offsetHeight > box.clientHeight); i++) {
            for (const el of [inner, ...inner.querySelectorAll("*")]) {
              el.style.fontSize = parseFloat(getComputedStyle(el).fontSize) * 0.95 + "px";
            }
          }
        }
      }`);
      await page.screenshot({ path: file, omitBackground: !opaque, clip: { x: 0, y: 0, width: width ?? SIZE.width, height } });
    }
  } finally {
    await browser.close();
  }
}

/** Under the picture: the backdrop's tint and the card's shadow. */
const backdropHtml = () => `<div class="backdrop"></div><div class="card shadow"></div>`;
/** The card's shape, white on black, which becomes the picture's alpha. */
const maskHtml = () => `<div class="card mask"></div>`;

/** Over the picture's top: the hook, and a faint rim that sharpens the card's edge. */
function hookHtml(words: string): string {
  const list = words.split(/\s+/).filter(Boolean);
  const text = list.map((w, i) => (i === list.length - 1 && list.length > 1 ? `<em>${escape(w)}</em>` : escape(w))).join(" ");
  return `<div class="box head"><div>${text}</div></div><div class="card rim"></div>`;
}

const PLAY = `<svg viewBox="0 0 24 24"><path d="M6 3.5v17a1 1 0 0 0 1.5.86l14-8.5a1 1 0 0 0 0-1.72l-14-8.5A1 1 0 0 0 6 3.5z" fill="currentColor"/></svg>`;

function captionHtml(text: string): string {
  const words = text.split(" ").map((w) => (FIGURE.test(w) ? `<b>${escape(w)}</b>` : escape(w)));
  return `<div class="box cap"><div>${words.join(" ")}</div></div>`;
}

// ---- Making them --------------------------------------------------------------------------

export interface ShortsInput {
  projectId: string;
  /** The finished video's cache key; its Shorts are named after it. */
  videoKey: string;
  /** Data-directory-relative path of the finished video. */
  video: string;
  script: Script;
  timeline: Timeline;
  audio: SceneAudio[];
  /** Each scene's narration file, data-directory-relative, or "" for a silent scene. */
  narration?: string[];
  /** Hashtags of the video's publishing ideas, if written. */
  hashtags?: string[];
}

export interface MadeShort {
  file: string;
  description: string;
  title: string;
  hook: string;
  parts: { start: number; end: number }[];
  seconds: number;
}

const shortsFolder = (projectId: string) => projectRelativePath(projectId, "renders", "shorts");
export const shortsManifest = (projectId: string, videoKey: string) =>
  `${shortsFolder(projectId)}/${videoKey}-v${SHORTS_VERSION}.json`;

/** The Shorts of a finished video, once all of them exist. */
export async function readShorts(dataDir: string, projectId: string, videoKey: string): Promise<MadeShort[] | undefined> {
  const manifest = toAbsolute(dataDir, shortsManifest(projectId, videoKey));
  if (!existsSync(manifest)) return undefined;
  const made = JSON.parse(await readFile(manifest, "utf8")) as MadeShort[];
  return made.every((s) => existsSync(toAbsolute(dataDir, s.file))) ? made : undefined;
}

interface Planned {
  parts: Part[];
  hook: string;
  title: string;
  hashtags: string[];
}

/**
 * Makes the Shorts of a finished video, chosen by rules or as the owner planned them. Each file is
 * written whole or not at all, and one that exists is kept, so an interrupted run continues.
 */
export async function makeShorts(
  dataDir: string,
  input: ShortsInput,
  settings: ShortSettings,
  options: { signal?: AbortSignal; log?: (message: string) => void; plan?: OwnerShort[] } = {},
): Promise<MadeShort[]> {
  const { signal, log } = options;
  const { projectId, videoKey, script, timeline, audio } = input;
  const wavs = await Promise.all(
    (input.narration ?? []).map((file) => (file ? readFile(toAbsolute(dataDir, file)).catch(() => undefined) : undefined)),
  );
  const sentences = spokenSentences(script, timeline, audio, wavs);
  const planned: Planned[] = options.plan
    ? options.plan.map((owner) => {
        const parts = resolveParts(sentences, settings, owner.parts);
        const hook = owner.hook?.trim() || headline(script, sentences, parts[0]!);
        return { parts, hook, title: owner.title?.trim() || shortTitle(sentences[parts[0]!.first]!.text, hook), hashtags: owner.hashtags ?? input.hashtags ?? [] };
      })
    : pickMoments(sentences, settings).map((moment) => {
        const hook = headline(script, sentences, moment);
        return { parts: [moment], hook, title: shortTitle(sentences[moment.first]!.text, hook), hashtags: input.hashtags ?? [] };
      });
  for (const short of planned) {
    const seconds = partSeconds(short.parts);
    if (seconds > MAX_SHORT_SECONDS) throw new Error(`"${short.title}" would last ${seconds.toFixed(0)}s; a Short is at most ${MAX_SHORT_SECONDS}s`);
  }
  const folder = shortsFolder(projectId);
  await mkdir(toAbsolute(dataDir, folder), { recursive: true });
  const video = toAbsolute(dataDir, input.video);
  const made: MadeShort[] = [];

  for (const [n, short] of planned.entries()) {
    const cuts = short.parts.map(({ start, end }) => ({ start: Number(start.toFixed(3)), end: Number(end.toFixed(3)) }));
    // Named by what it shows, so a file of an earlier choice is never taken for this one.
    const id = createHash("sha256").update(JSON.stringify([cuts, short.hook])).digest("hex").slice(0, 10);
    const name = `${videoKey}-v${SHORTS_VERSION}-${n + 1}-${id}`;
    const file = `${folder}/${name}.mp4`;
    const seconds = partSeconds(short.parts);
    const scenes = [...new Set(short.parts.flatMap((p) => sentences.slice(p.first, p.last + 1).map((s) => s.scene)))].map((i) => script.scenes[i]!);
    const description = `${folder}/${name}.txt`;
    await writeFile(toAbsolute(dataDir, description), describeShort(script, scenes, short.title, short.hashtags));
    made.push({ file, description, title: short.title, hook: short.hook, parts: cuts, seconds });

    const destination = toAbsolute(dataDir, file);
    if (existsSync(destination)) continue;
    const work = await mkdtemp(path.join(os.tmpdir(), "short-"));
    try {
      // Captions in the Short's own time: each shows until the next begins.
      const chunks: Chunk[] = [];
      let offset = 0;
      for (const part of short.parts) {
        for (const sentence of sentences.slice(part.first, part.last + 1)) {
          for (const c of captionChunks(sentence)) chunks.push({ text: c.text, start: c.start - part.start + offset, end: c.end - part.start + offset });
        }
        offset += part.end - part.start;
      }
      const captions = chunks.map((c, k) => ({
        file: path.join(work, `caption-${k}.png`),
        html: captionHtml(c.text),
        y: CAPTION.top,
        height: CAPTION.height,
        from: Math.max(0, c.start),
        to: Math.min(seconds, chunks[k + 1]?.start ?? seconds),
      }));
      const hook = { file: path.join(work, "hook.png"), html: hookHtml(short.hook), y: 0, height: CARD_BOTTOM + 4 };
      const backdrop = { file: path.join(work, "backdrop.png"), html: backdropHtml(), y: 0, height: SIZE.height };
      const mask = { file: path.join(work, "mask.png"), html: maskHtml(), y: 0, height: CARD.height, width: CARD.width, opaque: true };
      const cta = {
        file: path.join(work, "cta.png"),
        html: `<div class="box cta"><div>${PLAY}FULL DOCUMENTARY ON THE CHANNEL</div></div>`,
        y: CTA.top,
        height: CTA.height,
        from: Math.max(0, seconds - CTA_SECONDS),
      };
      const overlays = [hook, ...captions, cta];
      await drawOverlays([backdrop, mask, ...overlays]);
      const partial = `${destination}.part`;
      try {
        const layers = { backdrop: backdrop.file, mask: mask.file, overlays };
        await runTool("ffmpeg", shortArgs({ video, parts: short.parts, fps: timeline.fps, ...layers }, partial), signal, 300_000 + seconds * 20_000);
        const info = await probe(partial);
        const picture = info.streams.find((s) => s.codec_type === "video");
        const duration = Number(info.format.duration);
        if (picture?.width !== SIZE.width || picture.height !== SIZE.height || !info.streams.some((s) => s.codec_type === "audio") ||
          Math.abs(duration - seconds) > 0.2) {
          throw new Error(`Short ${n + 1} failed verification: ${picture?.width}x${picture?.height}, ${duration}s, expected ${seconds.toFixed(2)}s`);
        }
        await rename(partial, destination);
      } finally {
        await rm(partial, { force: true });
      }
      log?.(`short ${n + 1} of ${planned.length}: ${seconds.toFixed(1)}s in ${short.parts.length} part(s), "${short.hook}"`);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
  // Shorts of this video from an earlier choice of moments or an earlier look, and their lists.
  const kept = new Set(made.flatMap((m) => [m.file, m.description]).map((f) => path.posix.basename(f)));
  kept.add(path.posix.basename(shortsManifest(projectId, videoKey)));
  for (const name of await readdir(toAbsolute(dataDir, folder))) {
    if (/-v\d+(-|\.json$)/.test(name) && name.startsWith(`${videoKey}-v`) && !kept.has(name)) await rm(toAbsolute(dataDir, `${folder}/${name}`), { force: true });
  }
  // Written last: its presence means every Short is finished.
  const manifest = toAbsolute(dataDir, shortsManifest(projectId, videoKey));
  await writeFile(`${manifest}.part`, JSON.stringify(made, null, 2));
  await rename(`${manifest}.part`, manifest);
  return made;
}
