// Portraits of real people for the portrait card. They come from Wikimedia Commons, which states
// each file's licence, and enter the media library like any picture. Only a picture whose file
// name is the person's own name is used: a wrong face is worse than a text card.
import type { Db } from "../db/client.ts";
import type { StockItem, StockProvider } from "../providers/stock/types.ts";
import type { Media } from "./library.ts";
import { importStock } from "./stock.ts";

const words = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const NOT_A_PORTRAIT = /\b(with|and|at|meeting|conference|summit|signing|statue|monument|grave|house|stamp|signature|autograph|book|cover|crowd|team|family|visit|lecture|panel)\b/;

/** The best portrait of `person`: the file is named after them, and is upright or square, not a crowd. */
export function bestPortrait(person: string, items: StockItem[]): StockItem | undefined {
  const name = words(person);
  const parts = name.split(" ").filter(Boolean);
  if (parts.length < 2) return undefined;
  return items
    .map((item) => {
      const file = words(decodeURIComponent(item.pageUrl.replace(/^.*\/File:/, "")).replace(/\.(png|jpe?g)$/i, ""));
      const named = file.includes(name) ? 2 : parts.every((part) => file.includes(part)) ? 1 : 0;
      const extra = file.split(" ").filter((part) => part && !parts.includes(part) && !/^(\d{4}|\d{1,2}|crop|cropped|portrait|jpg|jpeg|png|official|photo|small|2x|nobg)$/.test(part));
      const shape = item.width / item.height;
      const score =
        named * 10 -
        extra.length * 2 +
        (shape >= 0.55 && shape <= 1.1 ? 4 : shape <= 1.5 ? 0 : -6) +
        (/portrait|official|headshot/.test(file) ? 3 : 0) -
        (NOT_A_PORTRAIT.test(file) ? 12 : 0) +
        (item.width >= 600 ? 1 : -3);
      return { item, score, named };
    })
    .filter((x) => x.named > 0 && x.score > 0)
    .sort((a, b) => b.score - a.score)[0]?.item;
}

export async function findPortrait(
  deps: { db: Db; dataDir: string; fetcher?: typeof fetch },
  providers: StockProvider[],
  person: string,
  signal?: AbortSignal,
): Promise<Media | undefined> {
  const provider = providers.find((p) => p.id === "wikimedia");
  if (!provider) return undefined;
  const found = await provider.search(person, "image", signal);
  const item = bestPortrait(person, found);
  return item ? importStock(deps, { ...item, title: `Portrait of ${person} (${item.title})`.slice(0, 200) }, signal) : undefined;
}
