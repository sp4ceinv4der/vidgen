import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { ffmpegPath } from "../ffmpeg.ts";
import { resolveDataDir, ROOT_DIR } from "../paths.ts";
import { landRings, landSource, mapData, mapSources } from "./map.ts";
import { imagesIn, type Visual } from "./templates.ts";

const require = createRequire(import.meta.url);
const asset = (name: string) => readFileSync(new URL(`./web/${name}`, import.meta.url), "utf8");
const source = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");

export const STAGE = { width: 1920, height: 1080 };

// Fonts are embedded so output is identical on Windows and macOS, with no network access.
const FONTS = [
  ["Inter", "inter", 500, "normal"],
  ["Inter", "inter", 700, "normal"],
  ["Inter", "inter", 900, "normal"],
  ["DocSerif", "source-serif-4", 600, "normal"],
  ["DocSerif", "source-serif-4", 600, "italic"],
  ["DocSerif", "source-serif-4", 900, "normal"],
] as const;

const fontFile = (name: string, weight: number, style: string) =>
  require.resolve(`@fontsource/${name}/files/${name}-latin-${weight}-${style}.woff2`);

// Browser builds of the map library, in load order.
const D3 = ["d3-array", "d3-geo"].map((name) => path.join(ROOT_DIR, "node_modules", name, "dist", `${name}.min.js`));

export function fontFaces(): string {
  return FONTS.map(([family, name, weight, style]) => {
    const data = readFileSync(fontFile(name, weight, style)).toString("base64");
    return `@font-face{font-family:${family};font-weight:${weight};font-style:${style};src:url(data:font/woff2;base64,${data}) format("woff2")}`;
  }).join("\n");
}

/** "media/..." files live in the data directory's library; others ship with the application. */
export function imagePath(file: string, dataDir: string): string {
  const parts = file.split("/");
  return file.startsWith("media/") ? path.join(dataDir, "library", ...parts) : path.join(ROOT_DIR, ...parts);
}

function imageBytes(file: string, dataDir: string): Buffer {
  try {
    return readFileSync(imagePath(file, dataDir));
  } catch {
    throw new Error(`Image not found: ${file}`);
  }
}

/** One representative frame from the opening of a piece of footage. */
const frameOf = (file: string) =>
  execFileSync(
    ffmpegPath("ffmpeg"),
    ["-v", "error", "-i", file, "-vf", "thumbnail=90,scale=1280:-2", "-frames:v", "1", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "3", "pipe:1"],
    { maxBuffer: 32 * 1024 * 1024 },
  );

const dataUrl = (file: string, dataDir: string) => {
  const footage = /\.(?:mp4|mov|webm)$/.test(file);
  const bytes = footage ? frameOf(imagePath(file, dataDir)) : imageBytes(file, dataDir);
  return `data:image/${file.endsWith(".png") ? "png" : "jpeg"};base64,${bytes.toString("base64")}`;
};

export interface SceneRenderSpec {
  visual: Visual;
  /** Start time in seconds, within the clip, of each sentence the visual refers to. */
  cues: Record<number, number>;
  frames: number;
  fps: number;
  width: number;
  height: number;
}

export function buildPage(spec: SceneRenderSpec, dataDir = resolveDataDir()): string {
  const { visual } = spec;
  const isMap = visual.template === "map";
  const isEarth = visual.template === "globe" || visual.template === "network";
  const data = {
    visual,
    cues: spec.cues,
    duration: spec.frames / spec.fps,
    images: Object.fromEntries(imagesIn(visual).map((file) => [file, dataUrl(file, dataDir)])),
    map: isMap ? mapData(visual) : undefined,
    land: isEarth ? landRings() : undefined,
  };
  // "<" is escaped so text in a script file cannot close the script element.
  const json = JSON.stringify(data).replaceAll("<", "\\u003c");
  const scripts = [
    ...(isMap || isEarth ? D3.map((file) => readFileSync(file, "utf8")) : []),
    ...(isMap ? [asset("geo.js")] : []),
    asset("design.js"),
    asset("runtime.js"),
    asset("collage.js"),
    ...(isEarth ? [asset("earth.js")] : []),
    asset(`templates/${visual.template}.js`),
  ];
  return `<!doctype html><html><head><meta charset="utf-8">
<style>${fontFaces()}\n${asset("style.css")}</style></head>
<body><div id="stage"></div>
<script>window.SCENE=${json}</script>
${scripts.map((code) => `<script>${code}</script>`).join("\n")}</body></html>`;
}

/**
 * Changes whenever the output of this visual can change: its template, shared code, design
 * values, fonts, images or map data.
 */
export function templateFingerprint(visual: Visual, dataDir = resolveDataDir()): string {
  const hash = createHash("sha256")
    .update(asset(`templates/${visual.template}.js`))
    .update(asset("design.js"))
    .update(asset("runtime.js"))
    .update(asset("collage.js"))
    .update(asset("style.css"))
    .update(source("./page.ts"))
    .update(source("./renderer.ts"));
  for (const [, name, weight, style] of FONTS) hash.update(readFileSync(fontFile(name, weight, style)));
  for (const file of imagesIn(visual)) hash.update(file).update(imageBytes(file, dataDir));
  if (visual.template === "globe" || visual.template === "network") {
    hash.update(asset("earth.js")).update(landSource());
    for (const file of D3) hash.update(readFileSync(file));
  }
  if (visual.template === "map") {
    for (const input of [...mapSources(visual.detail), ...D3.map((file) => readFileSync(file))]) hash.update(input);
  }
  return hash.digest("hex");
}
