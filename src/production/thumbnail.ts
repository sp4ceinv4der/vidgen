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

export interface Thumbnail {
  /** The picture or footage file. */
  picture: string;
  words: string;
  /** Shown when the picture is generated. */
  label?: string;
}

export async function makeThumbnail({ picture, words, label }: Thumbnail, destination: string): Promise<void> {
  const list = words.trim().split(/\s+/);
  if (list.length < 2 || list.length > 5) throw new Error("Use 2 to 5 words on the thumbnail");

  await mkdir(path.dirname(destination), { recursive: true });
  const frame = `${destination}.frame.jpg`;
  try {
    // Footage gives a frame from a little before its middle; a still picture has no length.
    const seconds = Number((await probe(picture)).format.duration);
    await runTool("ffmpeg", [
      "-y", "-v", "error",
      ...(seconds > 1 ? ["-ss", (seconds * 0.4).toFixed(2)] : []),
      "-i", picture, "-frames:v", "1", "-update", "1",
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
      await page.setContent(`<!doctype html><meta charset="utf-8"><style>${fontFaces()}
        body{margin:0;width:1280px;height:720px;overflow:hidden;font-family:Inter;color:#fff}
        img{position:absolute;width:100%;height:100%;filter:contrast(1.15) saturate(1.1)}
        .shade{position:absolute;inset:0;background:linear-gradient(20deg,rgba(0,0,0,0.88),rgba(0,0,0,0.35) 50%,rgba(0,0,0,0) 75%)}
        h1{position:absolute;left:56px;bottom:56px;margin:0;width:900px;font-weight:900;font-size:176px;
          line-height:0.98;letter-spacing:-0.02em;text-transform:uppercase;text-shadow:0 6px 28px rgba(0,0,0,0.7)}
        em{font-style:normal;color:#f5c33b}
        small{position:absolute;right:20px;top:20px;padding:8px 14px;background:rgba(15,21,30,0.75);font-size:22px;font-weight:500}</style>
        <img src="data:image/jpeg;base64,${image}"><div class="shade"></div><h1>${text}</h1>
        ${label ? `<small>${escape(label)}</small>` : ""}`);
      await page.evaluate("document.fonts.ready");
      // Shrink until the words fit the width and no more than the lower part of the picture.
      await page.evaluate(`{
        const h = document.querySelector("h1");
        for (let size = 176; size > 60 && (h.scrollWidth > h.clientWidth || h.offsetHeight > 560); size -= 4) {
          h.style.fontSize = size + "px";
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
