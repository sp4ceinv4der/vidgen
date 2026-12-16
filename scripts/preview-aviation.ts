// Silent, isolated scene renders. No app, jobs, model downloads or project files.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { ROOT_DIR, resolveDataDir } from "../src/paths.ts";
import { PlaywrightSceneRenderer } from "../src/render/renderer.ts";
import { visualSchema } from "../src/render/templates.ts";
import { aviationScenes } from "./aviation-scenes.ts";

const dataDir = resolveDataDir();
const out = join(ROOT_DIR, "tmp", "aviation");
const args = process.argv.slice(2);
const names = args.filter((a) => a !== "--json");
let db: Database.Database | undefined;
const samples = aviationScenes((prefix) => {
  db ??= new Database(join(dataDir, "database", "documentary.sqlite"), { readonly: true, fileMustExist: true });
  const rows = db.prepare(`select relative_path as path, credit from media where hash like ?
    and kind = 'image' and origin != 'generated' and generation_id is null`).all(prefix + "%") as { path: string; credit: string }[];
  if (rows.length !== 1) throw new Error(`Expected one library photograph for ${prefix}, found ${rows.length}`);
  return { file: rows[0]!.path.replace(/^library\//, ""), credit: rows[0]!.credit };
});

for (const name of names) {
  if (!samples.some((s) => s.name === name)) throw new Error("Choose terminal-window, cutaway or relay");
}
mkdirSync(out, { recursive: true });
const renderer = new PlaywrightSceneRenderer(dataDir);
try {
  for (const sample of samples) {
    if (names.length && !names.includes(sample.name)) continue;
    const visual = visualSchema.parse(sample.visual());
    const path = join(out, sample.name);
    writeFileSync(path + ".json", JSON.stringify(visual, null, 2) + "\n");
    if (!args.includes("--json")) {
      await renderer.render({ visual, cues: { 0: 1.2 }, frames: sample.seconds * 30, fps: 30, width: 2560, height: 1440 }, path + ".mp4");
    }
    console.log(path);
  }
} finally {
  db?.close();
}
