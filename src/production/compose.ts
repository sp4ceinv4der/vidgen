// The final video is built from one segment per scene, joined without re-encoding, and one
// audio track that is never cut. See docs/RENDERING.md.
import { open, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { runTool } from "../ffmpeg.ts";
import type { Timeline } from "./timeline.ts";

const AUDIO_RATE = 48_000;
const TRANSITIONS = { fade: "fade", dip: "fadeblack", wipe: "smoothleft", lay: "" };

/**
 * "lay": the new scene is laid over the old one like a sheet of paper dropped on a desk. It slides
 * in from below, easing to a stop, with a soft shadow, while the old scene stays where it is.
 */
function layFilter(seconds: number): string[] {
  const ease = `pow(1-min(t/${seconds}\,1)\,3)`;
  return [
    `[head]split[sheet][cast]`,
    // A strip above the sheet's edge, darkening towards it: the shadow it casts as it lands.
    `[cast]crop=iw:48:0:0,format=rgba,geq=r=0:g=0:b=0:a='140*pow(Y/H\\,2.2)'[shadow]`,
    `[tail]format=rgba[under]`,
    `[under][shadow]overlay=x=0:y='-48+H*${ease}':eval=frame[shaded]`,
    `[shaded][sheet]overlay=x=0:y='H*${ease}':eval=frame,format=yuv420p[mix]`,
  ];
}

export type Transition = keyof typeof TRANSITIONS;

export interface SegmentSpec {
  fps: number;
  transitionFrames: number;
  /** How this scene arrives; unused for the first scene. */
  transition: Transition;
  /** The previous scene's clip, whose last frames overlap this one. Absent for the first scene. */
  previous?: { file: string; frames: number };
  clip: { file: string; frames: number };
  last: boolean;
}

/**
 * Frames in a scene's segment: the transition into it plus its own picture, up to where the
 * next transition begins. Segments therefore add up to exactly the timeline's length.
 */
export function segmentFrames(spec: Pick<SegmentSpec, "clip" | "transitionFrames" | "last">): number {
  return spec.clip.frames - (spec.last ? 0 : spec.transitionFrames);
}

/** At most two inputs, so memory use and command length do not grow with the video. */
export function segmentArgs(spec: SegmentSpec, destination: string): string[] {
  const { fps, transitionFrames: overlap, previous, clip } = spec;
  const frames = segmentFrames(spec);
  const prepare = `fps=${fps},settb=AVTB`;
  const trim = (range: string) => `trim=${range},setpts=PTS-STARTPTS`;

  // Whole frames in a 1/fps time base: any rounding would add up over many joined segments.
  const finish: string[] = [`settb=1/${fps}`, "setpts=N"];
  if (!previous) finish.push("fade=t=in:st=0:d=0.5");
  if (spec.last) finish.push(`fade=t=out:st=${frames / fps - 1.5}:d=1.5`);
  finish.push("format=yuv420p");

  const filters = previous
    ? [
        `[0:v]${prepare},${trim(`end_frame=${overlap}`)}[tail]`,
        `[1:v]${prepare},split[h][b]`,
        `[h]${trim(`end_frame=${overlap}`)}[head]`,
        `[b]${trim(`start_frame=${overlap}:end_frame=${frames}`)}[body]`,
        ...(spec.transition === "lay"
          ? layFilter(overlap / fps)
          : [`[tail][head]xfade=transition=${TRANSITIONS[spec.transition]}:duration=${overlap / fps}:offset=0[mix]`]),
        `[mix][body]concat=n=2:v=1:a=0,${finish.join(",")}[v]`,
      ]
    : [`[0:v]${prepare},${trim(`end_frame=${frames}`)},${finish.join(",")}[v]`];

  // Seeking half a frame early lands exactly on the first overlapping frame.
  const seek = previous ? ["-ss", ((previous.frames - overlap - 0.5) / fps).toFixed(6), "-i", previous.file] : [];

  return [
    "-y", "-v", "error",
    ...seek,
    "-i", clip.file,
    "-filter_complex", filters.join(";"),
    "-map", "[v]", "-an", "-r", String(fps), "-frames:v", String(frames),
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
    "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
    "-f", "mp4", destination,
  ];
}

export async function renderSegment(spec: SegmentSpec, destination: string, signal?: AbortSignal): Promise<void> {
  const limit = 120_000 + (spec.clip.frames / spec.fps) * 30_000;
  await runTool("ffmpeg", segmentArgs(spec, destination), signal, limit);
  const frames = await countFrames(destination);
  if (frames !== segmentFrames(spec)) {
    throw new Error(`Segment has ${frames} frames; expected ${segmentFrames(spec)}`);
  }
}

export async function countFrames(file: string): Promise<number> {
  return Number((await probe(file)).streams.find((s) => s.codec_type === "video")?.nb_frames);
}

/**
 * Places each scene's narration at its exact sample position in one WAV. Narrations never
 * overlap, so the track is written straight to disk, one scene in memory at a time.
 * Reads the 16-bit mono WAV files written by tts/narration.ts.
 */
export async function writeNarrationTrack(timeline: Timeline, narrations: string[], destination: string): Promise<void> {
  const handle = await open(destination, "w");
  try {
    let rate = 0;
    let written = 0;
    const silence = Buffer.alloc(64 * 1024);
    const padTo = async (sample: number) => {
      for (let left = (sample - written) * 2; left > 0; left -= silence.length) {
        await handle.write(silence.subarray(0, Math.min(left, silence.length)));
      }
      written = Math.max(written, sample);
    };

    for (const [i, file] of narrations.entries()) {
      if (!file) continue; // a silent scene
      const wav = await readFile(file);
      const sampleRate = wav.readUInt32LE(24);
      if (!rate) {
        rate = sampleRate;
        await handle.write(Buffer.alloc(44)); // header, filled in at the end
      } else if (sampleRate !== rate) {
        throw new Error(`Narration files differ in sample rate (${rate} and ${sampleRate})`);
      }
      const start = Math.round((timeline.scenes[i]!.narrationFrame / timeline.fps) * rate);
      if (start < written) throw new Error(`Narration ${i + 1} would overlap the one before it`);
      await padTo(start);
      const samples = wav.subarray(44, 44 + wav.readUInt32LE(40));
      await handle.write(samples);
      written += samples.length / 2;
    }
    await padTo(Math.round((timeline.totalFrames / timeline.fps) * rate));

    const header = Buffer.alloc(44);
    header.write("RIFF", 0);
    header.writeUInt32LE(36 + written * 2, 4);
    header.write("WAVEfmt ", 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20); // PCM
    header.writeUInt16LE(1, 22); // mono
    header.writeUInt32LE(rate, 24);
    header.writeUInt32LE(rate * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write("data", 36);
    header.writeUInt32LE(written * 2, 40);
    await handle.write(header, 0, header.length, 0);
  } finally {
    await handle.close();
  }
}

/**
 * Writes the FFmpeg concat list. Entries are relative to the list's folder, so the command
 * line stays short and data-directory paths need no quoting. Durations are stated because an
 * MP4 header rounds them to milliseconds, which would add up from segment to segment.
 */
export async function writeSegmentList(
  listFile: string,
  segments: { file: string; frames: number }[],
  fps: number,
): Promise<void> {
  const folder = path.dirname(listFile);
  const lines = segments.map(
    ({ file, frames }) =>
      `file '${path.relative(folder, file).split(path.sep).join("/")}'
duration ${(frames / fps).toFixed(6)}`,
  );
  await writeFile(listFile, `${lines.join("\n")}\n`);
}

export interface Music {
  file: string;
  /** Relative to the narration's loudness. */
  levelDb: number;
}

const LOUDNESS = -16;

/** Joins the segments by copying their video, and adds the loudness-normalised sound. */
export function muxArgs(
  timeline: Pick<Timeline, "totalFrames" | "fps">,
  segmentList: string,
  narration: string,
  destination: string,
  music?: Music,
): string[] {
  const { fps } = timeline;
  const seconds = timeline.totalFrames / fps;
  // The list's durations are in microseconds; this removes what is left of that rounding.
  const onGrid = (time: string) => `round(${time}*TB*${fps})/(TB*${fps})`;
  // loudnorm raises the sample rate internally, so resample after it.
  const normalise = (loudness: number, peak: number) =>
    `aresample=${AUDIO_RATE},loudnorm=I=${loudness}:TP=${peak}:LRA=11,aresample=${AUDIO_RATE}`;
  const sound = music
    ? [
        "-filter_complex",
        [
          `[1:a]${normalise(LOUDNESS, -1.5)},aformat=channel_layouts=stereo,apad[voice]`,
          `[2:a]${normalise(LOUDNESS + music.levelDb, -3)},aformat=channel_layouts=stereo,atrim=0:${seconds},` +
            `afade=t=in:d=2,afade=t=out:st=${Math.max(0, seconds - 3)}:d=3[bed]`,
          // The limiter only catches peaks where the two add up; it does not raise the level.
          "[voice][bed]amix=inputs=2:duration=shortest:normalize=0,alimiter=limit=0.84:level=false[a]",
        ].join(";"),
        "-map", "0:v", "-map", "[a]",
      ]
    : [
        "-map", "0:v", "-map", "1:a",
        "-af", `${normalise(LOUDNESS, -1.5)},apad,atrim=0:${seconds},aformat=channel_layouts=stereo`,
      ];
  return [
    "-y", "-v", "error",
    "-f", "concat", "-i", segmentList,
    "-i", narration,
    // Looped, so a short track lasts the whole video.
    ...(music ? ["-stream_loop", "-1", "-i", music.file] : []),
    ...sound,
    "-c:v", "copy", "-bsf:v", `setts=pts=${onGrid("PTS")}:dts=${onGrid("DTS")}`,
    "-c:a", "aac", "-b:a", "192k",
    "-movflags", "+faststart",
    "-f", "mp4", destination,
  ];
}

export async function mux(
  timeline: Pick<Timeline, "totalFrames" | "fps">,
  segmentList: string,
  narration: string,
  destination: string,
  signal?: AbortSignal,
  music?: Music,
): Promise<void> {
  const limit = 600_000 + (timeline.totalFrames / timeline.fps) * 4_000;
  await runTool("ffmpeg", muxArgs(timeline, segmentList, narration, destination, music), signal, limit);
}

export async function probe(file: string) {
  const output = await runTool("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]);
  return JSON.parse(output) as {
    format: { duration: string };
    streams: { codec_type: string; codec_name: string; width?: number; height?: number; duration?: string; nb_frames?: string }[];
  };
}
