// A photograph of a named place for the place card, from the same free libraries as other
// pictures. A photograph is used only when its title names the place; otherwise the scene stays a map.
import type { Db } from "../db/client.ts";
import type { StockItem, StockProvider } from "../providers/stock/types.ts";
import type { Media } from "./library.ts";
import { importStock } from "./stock.ts";

const words = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter((w) => w.length > 2);

const FILLER = new Set(["the", "and", "data", "center", "centre", "county", "city", "state", "texas", "virginia"]);

/** The most fitting landscape photograph: its title shares the place's distinctive words. */
export function bestPlacePhoto(place: string, items: StockItem[]): StockItem | undefined {
  const named = words(place);
  const key = named.filter((w) => !FILLER.has(w));
  const need = key.length ? key : named;
  return items
    .filter((i) => i.kind === "image" && i.width >= 1400 && i.width / i.height >= 1.2)
    .map((i) => {
      const title = words(`${i.title} ${decodeURIComponent(i.pageUrl.split("File:")[1] ?? "")}`);
      const hits = need.filter((w) => title.includes(w)).length;
      return { i, score: hits * 10 + (title.some((w) => w === "aerial" || w === "building" || w === "campus" || w === "exterior") ? 2 : 0) - (/\b(map|logo|flag|plan|diagram|poster)\b/i.test(i.title) ? 12 : 0) };
    })
    .filter((x) => x.score >= 10 && x.score >= need.length * 5)
    .sort((a, b) => b.score - a.score)[0]?.i;
}

export async function findPlacePhoto(
  deps: { db: Db; dataDir: string; fetcher?: typeof fetch },
  providers: StockProvider[],
  place: string,
  signal?: AbortSignal,
): Promise<Media | undefined> {
  const found: StockItem[] = [];
  for (const provider of providers.filter((p) => p.ready())) {
    try {
      found.push(...(await provider.search(place, "image", signal)));
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  const item = bestPlacePhoto(place, found);
  return item ? importStock(deps, item, signal) : undefined;
}
