// What a drawn card is dressed with when the video is produced: the newspaper page behind it,
// set from the documentary's own words, and a photograph cut from footage the video already
// shows. Nothing is invented, and generated pictures are left out so none can pass for a record.
import { mediaReference, type Media } from "../media/library.ts";
import type { Script } from "../production/script.ts";
import { stems } from "../words.ts";
import { clip } from "./visuals.ts";

type Scene = Pick<Script["scenes"][number], "chapter" | "narration" | "visual">;

const PRESSED = ["title", "timeline", "bars", "statement", "kinetic", "outro", "brand", "portrait"];
const PICTURED = ["kinetic", "outro"];
/** Shared words worth at least one word found in a third of the descriptions. */
const RELEVANT = Math.log(1 + 3);

export function dress<T extends Scene>(scenes: T[], title: string, media: Media[]): T[] {
  const real = new Map(
    media.filter((m) => m.kind !== "audio" && m.origin !== "generated").map((m) => [mediaReference(m), m]),
  );
  const shown = scenes.flatMap((scene, index) => {
    const { visual } = scene;
    const source = visual.template === "clip" ? visual.source : visual.template === "photo" ? visual.slides[0]!.image.file : "";
    const item = real.get(source);
    return item ? [{ index, chapter: scene.chapter, source, credit: item.credit }] : [];
  });
  const copy = new Map<string | undefined, string>();
  for (const scene of scenes) {
    copy.set(scene.chapter, `${copy.get(scene.chapter) ?? ""} ${scene.narration.join(" ")}`.trim());
  }

  // How much a shared word says: one found in many descriptions ("data", "network") says little.
  const described = shown.map((s) => stems(real.get(s.source)!.description));
  const spread = new Map<string, number>();
  for (const set of described) for (const stem of set) spread.set(stem, (spread.get(stem) ?? 0) + 1);
  const weight = (stem: string) => Math.log(1 + shown.length / (spread.get(stem) ?? shown.length));
  // Words on the card count double: they are what the viewer reads beside the picture.
  const relevance = (scene: Scene, i: number) => {
    const visual = scene.visual;
    const lines: (string | { text: string })[] = "lines" in visual ? visual.lines : [];
    const read = stems(lines.map((l) => (typeof l === "string" ? l : l.text)).join(" "));
    const heard = stems(scene.narration.join(" "));
    return [...described[i]!].reduce((sum, stem) => sum + weight(stem) * ((read.has(stem) ? 2 : 0) + (heard.has(stem) ? 1 : 0)), 0);
  };

  // A picture must share a word with what the card itself says: narration alone is not enough to
  // put a photograph beside a line it has nothing to do with.
  const reads = (scene: Scene, i: number) => {
    const visual = scene.visual;
    const lines: (string | { text: string })[] = "lines" in visual ? visual.lines : [];
    const read = stems(lines.map((l) => (typeof l === "string" ? l : l.text)).join(" "));
    return [...described[i]!].some((stem) => read.has(stem));
  };

  // Only a picture of what the card is about: a still that merely comes next in the chapter (power
  // lines beside "training a model") is worse than none. The closest pairs across the whole video
  // are matched first, so a picture goes to the card it suits best. Each picture once, and not
  // beside the scene that shows it moving.
  const pairs = scenes.flatMap((scene, index) => {
    const { visual } = scene;
    // A card that asks a question shows curiosity, not an unrelated photograph.
    const asks = visual.template === "kinetic" && visual.lines.at(-1)!.text.trim().endsWith("?");
    if (!PICTURED.includes(visual.template) || asks || ("picture" in visual && visual.picture)) return [];
    return shown.flatMap((s, i) =>
      Math.abs(s.index - index) > 1 && (s.chapter === scene.chapter || visual.template === "outro")
        ? [{ index, shot: s, score: relevance(scene, i) }]
        : [],
    );
  }).filter((p) => p.score >= RELEVANT && reads(scenes[p.index]!, shown.indexOf(p.shot))).sort((a, b) => b.score - a.score || a.index - b.index);
  const picked = new Map<number, (typeof shown)[number]>();
  const used = new Set<string>();
  for (const { index, shot } of pairs) {
    if (picked.has(index) || used.has(shot.source)) continue;
    picked.set(index, shot);
    used.add(shot.source);
  }

  return scenes.map((scene, index) => {
    const { visual, chapter } = scene;
    if (!PRESSED.includes(visual.template)) return scene;
    const words = copy.get(chapter);
    const dressed = {
      ...visual,
      press: { masthead: clip(title, 80), ...(chapter && { section: clip(chapter, 80) }), ...(words && { copy: clip(words, 3500) }) },
    };
    const pick = picked.get(index);
    if (pick) Object.assign(dressed, { picture: { file: pick.source, credit: pick.credit } });
    return { ...scene, visual: dressed };
  });
}

const RADIANS = Math.PI / 180;
/** Great-circle distance in degrees between two [longitude, latitude] points. */
const apart = (a: [number, number], b: [number, number]) =>
  Math.acos(
    Math.min(1, Math.max(-1,
      Math.sin(a[1] * RADIANS) * Math.sin(b[1] * RADIANS) +
        Math.cos(a[1] * RADIANS) * Math.cos(b[1] * RADIANS) * Math.cos((a[0] - b[0]) * RADIANS))),
  ) / RADIANS;

/**
 * A map that follows another map nearby carries on from where that one ended, instead of opening
 * on the whole globe again. Maps far apart still open on the globe: that is the journey.
 */
export function linkMaps<T extends Pick<Scene, "visual">>(scenes: T[]): T[] {
  return scenes.map((scene, index) => {
    const { visual } = scene;
    const before = scenes[index - 1]?.visual;
    if (visual.template !== "map" || before?.template !== "map") return scene;
    const last = before.camera.at(-1)!;
    // A map creeps 10% closer over its length, and a linked one ends where it was heading.
    const from = { center: last.center, zoom: Math.min(150, last.zoom * 1.1) };
    if (apart(from.center, visual.camera[0]!.center) > 30) return scene;
    return { ...scene, visual: { ...visual, from } };
  });
}

const LOOKS = ["paper", "dusk", "coral", "blueprint", "ink"] as const;
const OPENINGS = ["globe", "pullback", "push", "drift"] as const;

/**
 * Maps that the planner left unstyled get a look per chapter and a camera arrival per scene, so a
 * video with many maps does not show the same one again and again. A look held for a whole chapter
 * reads as a choice; the arrival changes from map to map. What the planner or the owner set stays.
 * Run after linkMaps: a map that glides on from the last one keeps that.
 */
export function varyMaps<T extends Pick<Scene, "visual" | "chapter">>(scenes: T[]): T[] {
  const chapters = [...new Set(scenes.map((s) => s.chapter))];
  let seen = 0;
  return scenes.map((scene) => {
    const { visual } = scene;
    if (visual.template !== "map") return scene;
    const n = seen++;
    const look = visual.look ?? LOOKS[chapters.indexOf(scene.chapter) % LOOKS.length]!;
    const opening = visual.opening ?? (visual.from ? undefined : OPENINGS[n % OPENINGS.length]);
    return { ...scene, visual: { ...visual, look, ...(opening && { opening }) } };
  });
}
