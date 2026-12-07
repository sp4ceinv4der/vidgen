// General web and news search, with page text. Needs a key; the free plan has a monthly allowance.
import { z } from "zod";
import { getJson, type Fetch, type Found, type SearchProvider } from "./types.ts";

const reply = z.object({
  results: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      content: z.string().default(""),
      raw_content: z.string().nullish(),
      published_date: z.string().nullish(),
    }),
  ),
});

export class TavilySearch implements SearchProvider {
  readonly id = "tavily";
  readonly name = "Tavily (web and news)";
  private readonly apiKey: () => string | undefined;
  private readonly fetcher: Fetch;

  constructor(options: { apiKey: () => string | undefined; fetcher?: Fetch }) {
    this.apiKey = options.apiKey;
    this.fetcher = options.fetcher ?? fetch;
  }

  ready(): boolean {
    return this.apiKey() !== undefined;
  }

  async search(query: string, signal?: AbortSignal): Promise<Found[]> {
    const init = {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey()}`, "content-type": "application/json" },
      body: JSON.stringify({
        query,
        max_results: 5,
        search_depth: "basic",
        include_raw_content: "text",
        include_published_date: true,
      }),
    };
    const body = reply.parse(await getJson(this.fetcher, "https://api.tavily.com/search", init, signal));
    return body.results.map((r) => ({
      url: r.url,
      title: r.title,
      publisher: new URL(r.url).hostname.replace(/^www\./, ""),
      text: r.raw_content || r.content,
      publishedAt: r.published_date ?? undefined,
    }));
  }
}
