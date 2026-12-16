import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { ffmpegPath } from "../ffmpeg.ts";
import { resolveDataDir, ROOT_DIR } from "../paths.ts";
import { landRings, landSource, mapData, mapSources } from "./map.ts";
import { imagesIn, type TemplateId, type Visual } from "./templates.ts";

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

// Animation libraries, loaded only by the templates that use them: GSAP (standard no-charge
// licence) for timelines, text, line drawing, morphing and motion paths; Rough.js (MIT) for the
// hand-drawn look; three.js (MIT) for 3D.
const modules = (...parts: string[]) => path.join(ROOT_DIR, "node_modules", ...parts);
const GSAP = ["gsap", "SplitText", "DrawSVGPlugin", "MorphSVGPlugin", "MotionPathPlugin"].map((name) => modules("gsap", "dist", `${name}.min.js`));
const ROUGH = [modules("roughjs", "bundled", "rough.js")];
/** three.js ships only as ES modules; the page imports them from in-memory URLs, so nothing is fetched. */
const THREE = [modules("three", "build", "three.core.js"), modules("three", "build", "three.module.js")];

const LIBRARIES: Partial<Record<TemplateId, { files: string[]; icons?: boolean; three?: boolean; desk?: boolean }>> = {
  morph: { files: GSAP, icons: true },
  flow: { files: GSAP, icons: true },
  sketch: { files: [...GSAP, ...ROUGH], icons: true },
  hall: { files: [...GSAP, ...THREE], three: true },
  unfold: { files: THREE, three: true, desk: true },
  paper: { files: THREE, three: true, desk: true },
};

/** Loads three.js before the template runs: the page's ready() waits for it. */
function threeLoader(): string[] {
  const [core, main] = THREE.map((file) => JSON.stringify(readFileSync(file, "utf8")).replaceAll("<", "\\u003c"));
  return [
    `window.LIBRARIES = (async () => {
  const url = (code) => URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  const core = url(${core});
  window.THREE = await import(url(${main}.replaceAll("./three.core.js", core)));
})();`,
    `{ const run = window.ready; window.ready = async () => { await window.LIBRARIES; return run(); }; }`,
  ];
}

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

/** An animation shown as a card over footage is drawn as the animation it holds, scaled down. */
function unwrap(visual: Visual): { visual: Visual; scale?: number; start?: number } {
  const shown = visual as unknown as { template: string; visual?: Visual; scale?: number; start?: number };
  return shown.template === "inset" ? { visual: shown.visual as Visual, scale: shown.scale ?? 0.62, start: shown.start ?? 0 } : { visual };
}

/** Hides the card until it arrives, and starts its animation then. */
const lateCard = (start: number) =>
  `<script>{const seek=window.seek;window.seek=(t)=>{document.getElementById("stage").style.visibility=t>=${start}?"visible":"hidden";seek(Math.max(0,t-${start}))}}</script>`;

/** The page is transparent, with the stage scaled down in the middle like a card laid on the footage. */
const insetStyle = (scale: number) =>
  `<style>html,body{background:transparent!important}#stage{position:absolute!important;left:${((1920 - 1920 * scale) / 2).toFixed(1)}px;top:${((1080 - 1080 * scale) / 2).toFixed(1)}px;transform:scale(${scale});transform-origin:0 0;border-radius:18px;box-shadow:0 0 0 12px #efe8da,0 40px 80px rgba(0,0,0,0.6)}</style>`;

export function buildPage(spec: SceneRenderSpec, dataDir = resolveDataDir()): string {
  const { visual, scale, start = 0 } = unwrap(spec.visual);
  const isMap = visual.template === "map";
  const isEarth = visual.template === "globe" || visual.template === "network";
  const data = {
    visual,
    // A card that arrives late runs on its own clock, which starts at its arrival.
    cues: start ? Object.fromEntries(Object.entries(spec.cues).map(([n, at]) => [n, Math.max(0.3, at - start)])) : spec.cues,
    duration: spec.frames / spec.fps - start,
    images: Object.fromEntries(imagesIn(visual).map((file) => [file, dataUrl(file, dataDir)])),
    map: isMap ? mapData(visual) : undefined,
    land: isEarth ? landRings() : undefined,
  };
  // "<" is escaped so text in a script file cannot close the script element.
  const json = JSON.stringify(data).replaceAll("<", "\\u003c");
  const needs = LIBRARIES[visual.template];
  const scripts = [
    ...(isMap || isEarth ? D3.map((file) => readFileSync(file, "utf8")) : []),
    ...(isMap ? [asset("geo.js")] : []),
    asset("design.js"),
    asset("runtime.js"),
    asset("collage.js"),
    ...(isEarth ? [asset("earth.js")] : []),
    ...(needs?.icons ? [asset("icons.js")] : []),
    ...(needs?.files ?? []).filter((file) => !THREE.includes(file)).map((file) => readFileSync(file, "utf8")),
    ...(needs?.three ? threeLoader() : []),
    ...(needs?.desk ? [asset("desk3d.js")] : []),
    asset(`templates/${visual.template}.js`),
  ];
  return `<!doctype html><html><head><meta charset="utf-8">
<style>${fontFaces()}\n${asset("style.css")}</style>${scale ? insetStyle(scale) : ""}</head>
<body><div id="stage"></div>
<script>window.SCENE=${json}</script>
${scripts.map((code) => `<script>${code}</script>`).join("\n")}${start ? lateCard(start) : ""}</body></html>`;
}

/**
 * Changes whenever the output of this visual can change: its template, shared code, design
 * values, fonts, images or map data.
 */
export function templateFingerprint(shown: Visual, dataDir = resolveDataDir()): string {
  const { visual, scale, start } = unwrap(shown);
  const hash = createHash("sha256")
    .update(asset(`templates/${visual.template}.js`))
    .update(asset("design.js"))
    .update(asset("runtime.js"))
    .update(asset("collage.js"))
    .update(asset("style.css"))
    .update(source("./page.ts"))
    .update(source("./renderer.ts"));
  if (scale) hash.update(insetStyle(scale));
  if (start) hash.update(lateCard(start));
  for (const [, name, weight, style] of FONTS) hash.update(readFileSync(fontFile(name, weight, style)));
  for (const file of imagesIn(visual)) hash.update(file).update(imageBytes(file, dataDir));
  if (visual.template === "globe" || visual.template === "network") {
    hash.update(asset("earth.js")).update(landSource());
    for (const file of D3) hash.update(readFileSync(file));
  }
  const needs = LIBRARIES[visual.template];
  if (needs?.icons) hash.update(asset("icons.js"));
  if (needs?.desk) hash.update(asset("desk3d.js"));
  for (const file of needs?.files ?? []) hash.update(readFileSync(file));
  if (visual.template === "map") {
    for (const input of [...mapSources(visual.detail), ...D3.map((file) => readFileSync(file))]) hash.update(input);
  }
  return hash.digest("hex");
}
