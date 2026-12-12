// Turns some of the photographs on the cards into cut-out figures with a yellow edge. Not every
// one: a device used everywhere stops being noticed.
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { media } from "../db/schema.ts";
import type { Cutter } from "../media/cutout.ts";
import { addMedia, mediaReference } from "../media/library.ts";
import { toAbsolute } from "../paths.ts";
import type { Script } from "../production/script.ts";

/** Marks library entries that are cut-outs of other entries. */
export const CUTOUT_PREFIX = "Cut-out: ";
/** Whole photographs shown between one cut-out and the next. */
const BETWEEN = 2;

export async function addCutouts(
  deps: { db: Db; dataDir: string; cutter?: Cutter; log?: (message: string) => void; progress?: (done: number, total: number) => void },
  script: Script,
): Promise<Script> {
  const { cutter } = deps;
  if (!cutter) return script;
  let since = BETWEEN;
  const wanted = script.scenes.filter((s) => (s.visual.template === "kinetic" || s.visual.template === "outro") && s.visual.picture).length;
  const total = Math.ceil(wanted / BETWEEN);
  let done = 0;
  deps.progress?.(0, total);
  const scenes: Script["scenes"] = [];
  for (const scene of script.scenes) {
    const { visual } = scene;
    const picture = visual.template === "kinetic" || visual.template === "outro" ? visual.picture : undefined;
    // A cut-out chosen by hand is kept as it is, and counts as one for the spacing.
    if (picture?.cutout) {
      since = 0;
      scenes.push(scene);
      continue;
    }
    // A photograph the owner wants whole (the cut lost what mattered) is shown whole.
    if (picture?.cutout === false) {
      since++;
      scenes.push(scene);
      continue;
    }
    const source = picture && deps.db.select().from(media).where(eq(media.relativePath, `library/${picture.file}`)).get();
    if (!source || since < BETWEEN) {
      if (source) since++;
      scenes.push(scene);
      continue;
    }
    let item;
    deps.progress?.(done, total);
    try {
      const file = await cutter(toAbsolute(deps.dataDir, source.relativePath));
      if (file) {
        // The same work as its source, so the same licence and credit.
        item = await addMedia(deps, file, {
          origin: source.origin,
          licence: source.licence,
          credit: source.credit,
          sourceUrl: source.sourceUrl ?? undefined,
          description: `${CUTOUT_PREFIX}${source.description}`,
        } as Parameters<typeof addMedia>[2]);
      }
    } catch (error) {
      // A cut-out is decoration: without it the card shows the whole photograph.
      deps.log?.(`cut-out skipped for ${scene.id}: ${(error as Error).message}`);
    }
    done++;
    deps.progress?.(done, total);
    if (!item) {
      scenes.push(scene);
      continue;
    }
    since = 0;
    scenes.push({
      ...scene,
      visual: { ...visual, picture: { file: mediaReference(item), credit: item.credit, cutout: true } } as typeof visual,
    });
  }
  return { ...script, scenes };
}
