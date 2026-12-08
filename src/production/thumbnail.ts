// The YouTube thumbnail: one picture from the video and a few large words.
// docs/DESIGN_SYSTEM.md: one dominant element, strong contrast, 2 to 5 words, readable small.
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { runTool } from "../ffmpeg.ts";
import { fontFaces } from "../render/page.ts";
import { launchBrowser } from "../render/renderer.ts";
import { probe } from "./compose.ts";

const SIZE = { width: 1280, height: 720 };

const escape = (text: string) => text.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Big words; a huge figure above them; or words with a circle and arrow on a detail. */
export const LAYOUTS = ["words", "number", "pointer"] as const;

export interface Thumbnail {
  /** The picture or footage file. */
  picture: string;
  words: string;
  layout?: (typeof LAYOUTS)[number];
  /** The figure of the "number" layout. */
  number?: string;
  /** Where the "pointer" circle goes, as fractions of the picture. */
  focus?: { x: number; y: number };
}

/** Footage gives a frame from a little before its middle; a still picture has no length. */
async function frameAt(picture: string): Promise<string[]> {
  const seconds = Number((await probe(picture)).format.duration);
  return [...(seconds > 1 ? ["-ss", (seconds * 0.4).toFixed(2)] : []), "-i", picture, "-frames:v", "1"];
}

/**
 * How well a frame is likely to read when small: contrast and colour, neither very dark nor
 * washed out. It cannot tell what the picture shows.
 */
export async function frameScore(picture: string): Promise<number> {
  const report = await runTool("ffmpeg", [
    "-v", "error", ...(await frameAt(picture)),
    "-vf", "scale=320:-2,format=yuv420p,signalstats,metadata=print:file=-", "-f", "null", "-",
  ]);
  const value = (name: string) => Number(new RegExp(`signalstats\\.${name}=([\\d.]+)`).exec(report)?.[1] ?? 0);
  return value("YHIGH") - value("YLOW") + value("SATAVG") - Math.abs(value("YAVG") - 115) * 0.5;
}

/** A ring around the focus. The arrow comes from above where there is room, clear of the words. */
function pointer({ x, y }: { x: number; y: number }): string {
  const cx = x * SIZE.width;
  const cy = y * SIZE.height;
  const towards = { x: x > 0.5 ? -1 : 1, y: y > 0.32 ? -1 : 1 };
  const at = (distance: number, across = 0) => {
    const unit = Math.SQRT1_2;
    return `${cx + towards.x * unit * distance - towards.y * unit * across},${cy + towards.y * unit * distance + towards.x * unit * across}`;
  };
  return `<svg viewBox="0 0 ${SIZE.width} ${SIZE.height}">
    <circle cx="${cx}" cy="${cy}" r="110"/>
    <polyline points="${at(300)} ${at(180)}"/>
    <polygon points="${at(124)} ${at(196, 44)} ${at(196, -44)}"/></svg>`;
}

export async function makeThumbnail(
  { picture, words, layout = "words", number = "", focus = { x: 0.68, y: 0.38 } }: Thumbnail,
  destination: string,
): Promise<void> {
  const list = words.trim().split(/\s+/);
  if (list.length < 2 || list.length > 5) throw new Error("Use 2 to 5 words on the thumbnail");
  if (layout === "number" && !number.trim()) throw new Error("Give the number to show");

  await mkdir(path.dirname(destination), { recursive: true });
  const frame = `${destination}.frame.jpg`;
  try {
    await runTool("ffmpeg", [
      "-y", "-v", "error", ...(await frameAt(picture)), "-update", "1",
      "-vf", `scale=${SIZE.width}:${SIZE.height}:force_original_aspect_ratio=increase,crop=${SIZE.width}:${SIZE.height}`,
      "-q:v", "2", frame,
    ]);
    const image = (await readFile(frame)).toString("base64");

    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({ viewport: SIZE });
      await page.route("**/*", (route) => route.abort());
      // The last word is highlighted.
      const text = list.map((w, i) => (i === list.length - 1 ? `<em>${escape(w)}</em>` : escape(w))).join(" ");
      const figure = layout === "number" ? `<strong>${escape(number.trim())}</strong>` : "";
      await page.setContent(`<!doctype html><meta charset="utf-8"><style>${fontFaces()}
        body{margin:0;width:1280px;height:720px;overflow:hidden;font-family:Inter;color:#fff}
        img{position:absolute;width:100%;height:100%;filter:contrast(1.15) saturate(1.1)}
        .shade{position:absolute;inset:0;background:linear-gradient(20deg,rgba(0,0,0,0.88),rgba(0,0,0,0.35) 50%,rgba(0,0,0,0) 75%)}
        .block{position:absolute;left:56px;bottom:56px;width:900px;font-weight:900;text-transform:uppercase;
          text-shadow:0 6px 28px rgba(0,0,0,0.7)}
        h1,strong{display:block;margin:0;line-height:0.98;letter-spacing:-0.02em}
        h1{font-size:${figure ? 96 : layout === "pointer" ? 124 : 176}px}
        strong{font-size:340px;color:#f5c33b;white-space:nowrap}
        em{font-style:normal;color:#f5c33b}
        strong+h1 em{color:#fff}
        svg{position:absolute;inset:0;width:1280px;height:720px;fill:none;stroke:#f5c33b;stroke-width:16;
          stroke-linecap:round;filter:drop-shadow(0 4px 12px rgba(0,0,0,0.8))}
        polygon{fill:#f5c33b;stroke:none}</style>
        <img src="data:image/jpeg;base64,${image}"><div class="shade"></div>
        ${layout === "pointer" ? pointer(focus) : ""}
        <div class="block">${figure}<h1>${text}</h1></div>`);
      await page.evaluate("document.fonts.ready");
      // Shrink until everything fits the width and stays within the picture.
      await page.evaluate(`{
        const block = document.querySelector(".block");
        const parts = [...block.children];
        for (let i = 0; i < 60 && (parts.some((p) => p.scrollWidth > p.clientWidth) || block.offsetHeight > 600); i++) {
          for (const part of parts) part.style.fontSize = parseFloat(getComputedStyle(part).fontSize) * 0.96 + "px";
        }
      }`);
      // A JPEG stays well under YouTube's 2 MB limit.
      await page.screenshot({ path: destination, type: "jpeg", quality: 90 });
    } finally {
      await browser.close();
    }
  } finally {
    await rm(frame, { force: true });
  }
}
