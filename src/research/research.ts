// Collects sources from every ready search provider. Only what was retrieved becomes a source.
import type { Found, SearchProvider } from "../providers/search/types.ts";

export const CATEGORIES = ["primary", "academic", "institutional", "journalism", "secondary"] as const;
export type Category = (typeof CATEGORIES)[number];

export interface Source extends Found {
  provider: string;
  category: Category;
}

const MAX_SOURCES = 30;
const MAX_TEXT = 40_000;
const MIN_TEXT = 200;

const JOURNALISM = ["reuters.com", "apnews.com", "bbc.com", "bbc.co.uk", "nytimes.com", "theguardian.com", "ft.com",
  "economist.com", "aljazeera.com", "washingtonpost.com", "npr.org"];
const INSTITUTIONAL = ["un.org", "unesco.org", "worldbank.org", "imf.org", "oecd.org", "nasa.gov", "si.edu"];

/** A rough guide from the address, not a judgement that the source is right. */
export function categorize(provider: string, url: string): Category {
  if (provider === "openalex") return "academic";
  const host = new URL(url).hostname.replace(/^www\./, "");
  const within = (domains: string[]) => domains.some((d) => host === d || host.endsWith(`.${d}`));
  if (within(INSTITUTIONAL) || /(^|\.)int$|museum/.test(host)) return "institutional";
  if (/(^|\.)(gov|mil)(\.[a-z]{2})?$/.test(host)) return "primary";
  if (/(^|\.)(edu|ac)(\.[a-z]{2})?$/.test(host)) return "academic";
  return within(JOURNALISM) ? "journalism" : "secondary";
}

/** Text as compared: case, spacing and typographic punctuation do not matter. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

export const quoteAppears = (quote: string, text: string) =>
  normalize(quote).length >= 15 && normalize(text).includes(normalize(quote));

export async function gatherSources(
  providers: SearchProvider[],
  queries: string[],
  signal?: AbortSignal,
): Promise<{ sources: Source[]; errors: string[] }> {
  const errors: string[] = [];
  const perProvider = await Promise.all(
    providers
      .filter((p) => p.ready())
      .map(async (provider) => {
        const results: Source[] = [];
        for (const query of queries) {
          signal?.throwIfAborted();
          try {
            for (const found of await provider.search(query, signal)) {
              if (found.text.trim().length < MIN_TEXT || !/^https?:\/\//.test(found.url)) continue;
              const text = found.text.slice(0, MAX_TEXT);
              results.push({ ...found, text, provider: provider.id, category: categorize(provider.id, found.url) });
            }
          } catch (error) {
            errors.push(`${provider.name}: ${(error as Error).message}`);
            break; // A provider that fails once is likely to fail again.
          }
        }
        return results;
      }),
  );

  // Taken in turn from each provider, so that none crowds out the others. The same page, or the
  // same text republished elsewhere, counts once.
  const sources: Source[] = [];
  const seen = new Set<string>();
  const longest = Math.max(0, ...perProvider.map((list) => list.length));
  for (let i = 0; i < longest && sources.length < MAX_SOURCES; i++) {
    for (const list of perProvider) {
      const source = list[i];
      if (!source || sources.length >= MAX_SOURCES) continue;
      const keys = [source.url.replace(/[#?].*$|\/$/g, ""), normalize(source.text).slice(0, 300)];
      if (keys.some((key) => seen.has(key))) continue;
      keys.forEach((key) => seen.add(key));
      sources.push(source);
    }
  }
  return { sources, errors };
}
