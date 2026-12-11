// The video's description, written from what is in the video: summary, chapters at their real
// times, sources, credits that licences require, and disclosure of what was generated.
import { GENERATED_LABEL } from "../media/library.ts";
import type { Script } from "./script.ts";
import type { Timeline } from "./timeline.ts";

/** YouTube refuses longer descriptions. */
export const DESCRIPTION_LIMIT = 5_000;

function stamp(seconds: number): string {
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`;
}

function values(value: unknown, key: string): string[] {
  if (Array.isArray(value)) return value.flatMap((child) => values(child, key));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([k, child]) =>
    k === key && typeof child === "string" ? [child] : values(child, key),
  );
}

export function describeVideo(script: Script, timeline: Timeline): string {
  const chapters = script.scenes.flatMap((scene, i) =>
    scene.chapter && scene.chapter !== script.scenes[i - 1]?.chapter
      ? [`${stamp(timeline.scenes[i]!.startFrame / timeline.fps)} ${scene.chapter}`]
      : [],
  );
  const visuals = script.scenes.map((s) => s.visual);
  const labelled = (credit: string) => credit.startsWith(GENERATED_LABEL);
  const generated = values(visuals, "label").includes(GENERATED_LABEL) || values(visuals, "credit").some(labelled);
  const credits = [...new Set([...values(visuals, "credit"), ...(script.music?.credit ? [`Music: ${script.music.credit}`] : [])])]
    .filter((credit) => !labelled(credit));

  const sections = [
    script.title,
    script.summary ?? script.topic,
    // YouTube shows chapters only when there are at least three.
    chapters.length >= 3 && `Chapters\n${chapters.join("\n")}`,
    script.sources.length > 0 && `Sources\n${script.sources.map((s) => `- ${s.title}: ${s.url}`).join("\n")}`,
    credits.length > 0 && `Footage, images and music\n${credits.map((c) => `- ${c}`).join("\n")}`,
    `The narration is a synthetic voice.${generated ? " Some scenes are AI-generated illustrations; they are not footage of real events." : ""}`,
  ];
  return `${sections.filter(Boolean).join("\n\n")}\n`;
}
