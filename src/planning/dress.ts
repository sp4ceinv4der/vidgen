// What a drawn card is dressed with when the video is produced: the newspaper page behind it,
// set from the documentary's own words, and a photograph cut from footage the video already
// shows. Nothing is invented, and generated pictures are left out so none can pass for a record.
import { mediaReference, type Media } from "../media/library.ts";
import type { Script } from "../production/script.ts";
import { clip } from "./visuals.ts";

type Scene = Pick<Script["scenes"][number], "chapter" | "narration" | "visual">;

const PRESSED = ["title", "timeline", "bars", "statement", "kinetic", "outro"];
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
    if (PICTURED.includes(visual.template)) {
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
