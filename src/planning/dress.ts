// What a drawn card is dressed with when the video is produced: the newspaper page behind it,
// set from the documentary's own words, and a photograph cut from footage the video already
// shows. Nothing is invented, and generated pictures are left out so none can pass for a record.
import { mediaReference, type Media } from "../media/library.ts";
import type { Script } from "../production/script.ts";
import { clip } from "./visuals.ts";

type Scene = Pick<Script["scenes"][number], "chapter" | "narration" | "visual">;

const PRESSED = ["title", "timeline", "bars", "statement", "kinetic", "outro", "brand", "portrait"];
const PICTURED = ["kinetic", "outro"];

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

  const used = new Set<string>();
  return scenes.map((scene, index) => {
    const { visual, chapter } = scene;
    if (!PRESSED.includes(visual.template)) return scene;
    const words = copy.get(chapter);
    const dressed = {
      ...visual,
      press: { masthead: clip(title, 80), ...(chapter && { section: clip(chapter, 80) }), ...(words && { copy: clip(words, 3500) }) },
    };
    // A card that asks a question shows curiosity, not an unrelated photograph.
    const asks = visual.template === "kinetic" && visual.lines.at(-1)!.text.trim().endsWith("?");
    if (PICTURED.includes(visual.template) && !asks && !("picture" in visual && visual.picture)) {
      // Each picture once, and not beside the scene that shows it moving.
      const pick = shown.find(
        (s) => !used.has(s.source) && Math.abs(s.index - index) > 1 && (s.chapter === chapter || visual.template === "outro"),
      );
      if (pick) {
        used.add(pick.source);
        Object.assign(dressed, { picture: { file: pick.source, credit: pick.credit } });
      }
    }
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
