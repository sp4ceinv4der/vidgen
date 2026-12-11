// Company logos for animations. They come from the same libraries as other pictures (Wikimedia
// Commons, which states each file's licence) and enter the media library like any picture.
// A logo is still a trademark: it is shown to name the company the narration talks about.
import sharp from "sharp";
import type { Db } from "../db/client.ts";
import { toAbsolute } from "../paths.ts";
import type { StockItem, StockProvider } from "../providers/stock/types.ts";
import type { Media } from "./library.ts";
import { importStock } from "./stock.ts";

const ORANGE = "#ff8a1f";
const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The best result for "<company> logo": its title names both, and its shape is a logo's. */
export function bestLogo(company: string, items: StockItem[]): StockItem | undefined {
  const name = words(company);
  if (!name) return undefined;
  const own = new Set(name.split(" "));
  return items
    .map((item) => {
      // The file's own name says most: "Google_logo_(2010-2013).svg" is an old version, and
      // "Oracle_Certified_Master_Logo.svg" is some other logo.
      const file = words(decodeURIComponent(item.pageUrl.replace(/^.*\/File:/, "")).replace(/\.(svg|png|jpe?g)$/i, ""));
      const named = file.includes(name) ? 3 : [...own].every((part) => file.includes(part)) ? 2 : 0;
      const extra = file.split(" ").filter((part) => part && !own.has(part) && !["logo", "logos", "svg", "png", "wordmark", "new"].includes(part));
      const shape = item.width / item.height;
      const score =
        named * 10 +
        (file.includes("logo") ? 5 : 0) -
        extra.length * 4 -
        (/\b(1[89]\d\d|20[01]\d)\b/.test(file) ? 8 : 0) -
        (/\b(old|former|vintage|history|building|office|headquarters|campus|icon|favicon)\b/.test(file) ? 8 : 0) +
        (shape > 0.3 && shape < 5 ? 1 : -5);
      return { item, score, named, extra: extra.length, logo: file.includes("logo") };
    })
    // A logo of the company itself: its name and "logo", with at most one more word.
    .filter((x) => x.named > 0 && x.score > 0 && x.extra <= 1 && x.logo)
    .sort((a, b) => b.score - a.score)[0]?.item;
}

export async function findLogo(
  deps: { db: Db; dataDir: string; fetcher?: typeof fetch },
  providers: StockProvider[],
  company: string,
  signal?: AbortSignal,
): Promise<Media | undefined> {
  const provider = providers.find((p) => p.id === "wikimedia");
  if (!provider) return undefined;
  const found = await provider.search(`${company} logo`, "image", signal);
  const item = bestLogo(company, found);
  return item ? importStock(deps, { ...item, title: `${company} logo (${item.title})`.slice(0, 200) }, signal) : undefined;
}

/**
 * The logo's own main colour, for the frame drawn round it: the most common clearly coloured
 * pixel, darkened a little so it shows on both light and dark footage. Orange when the logo is
 * black, white or grey.
 */
export async function frameColour(dataDir: string, relativePath: string): Promise<string> {
  const { data, info } = await sharp(toAbsolute(dataDir, relativePath))
    .resize(48, 48, { fit: "inside" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const buckets = new Map<number, { weight: number; count: number; r: number; g: number; b: number }>();
  for (let i = 0; i < info.width * info.height; i++) {
    const [r, g, b, a] = [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!, data[i * 4 + 3]!];
    const high = Math.max(r, g, b), low = Math.min(r, g, b);
    const saturation = high === 0 ? 0 : (high - low) / high;
    if (a < 200 || saturation < 0.35 || high < 70) continue;
    // Hue in 20 steps.
    const d = high - low;
    const hue = high === r ? ((g - b) / d + 6) % 6 : high === g ? (b - r) / d + 2 : (r - g) / d + 4;
    const key = Math.floor(hue * (20 / 6));
    const bucket = buckets.get(key) ?? { weight: 0, count: 0, r: 0, g: 0, b: 0 };
    bucket.weight += saturation;
    bucket.count++;
    bucket.r += r; bucket.g += g; bucket.b += b;
    buckets.set(key, bucket);
  }
  const top = [...buckets.values()].sort((a, b) => b.weight - a.weight)[0];
  if (!top || top.weight < 4) return ORANGE;
  const hex = [top.r, top.g, top.b].map((v) => Math.min(255, Math.round((v / top.count) * 0.9)).toString(16).padStart(2, "0"));
  return `#${hex.join("")}`;
}

/** True when the logo is white or very light on nothing, so it would vanish on a white card. */
export async function isLight(dataDir: string, relativePath: string): Promise<boolean> {
  const { data, info } = await sharp(toAbsolute(dataDir, relativePath))
    .resize(48, 48, { fit: "inside" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let seen = 0, sum = 0;
  for (let i = 0; i < info.width * info.height; i++) {
    if (data[i * 4 + 3]! < 128) continue;
    seen++;
    sum += (data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!) / 3;
  }
  return seen > 20 && sum / seen > 215 && seen < info.width * info.height * 0.95;
}
