import { z } from "zod";
import { getJson, type Fetch, type Found, type SearchProvider } from "./types.ts";

const API = "https://en.wikipedia.org/w/api.php";
const hits = z.object({ query: z.object({ search: z.array(z.object({ title: z.string() })) }).optional() });
const page = z.object({
  query: z.object({ pages: z.array(z.object({ title: z.string(), extract: z.string().optional(), fullurl: z.string() })) }),
});

export class WikipediaSearch implements SearchProvider {
  readonly id = "wikipedia";
  readonly name = "Wikipedia";
  private readonly contact: () => string | undefined;
  private readonly fetcher: Fetch;

  constructor(options: { contact: () => string | undefined; fetcher?: Fetch }) {
    this.contact = options.contact;
    this.fetcher = options.fetcher ?? fetch;
  }

  ready(): boolean {
    return true;
  }

  private get(parameters: Record<string, string>, signal?: AbortSignal) {
    const query = new URLSearchParams({ action: "query", format: "json", formatversion: "2", ...parameters });
    // Wikimedia asks automated clients to say how to reach their operator.
    const contact = this.contact();
    const headers = { "user-agent": `DocumentaryStudio/0.1${contact ? ` (${contact})` : ""}` };
    return getJson(this.fetcher, `${API}?${query}`, { headers }, signal);
  }

  async search(query: string, signal?: AbortSignal): Promise<Found[]> {
    const found = hits.parse(await this.get({ list: "search", srsearch: query, srlimit: "2" }, signal));
    const results: Found[] = [];
    for (const { title } of found.query?.search ?? []) {
      const parameters = { titles: title, prop: "extracts|info", explaintext: "1", inprop: "url" };
      const article = page.parse(await this.get(parameters, signal)).query.pages[0];
      if (article?.extract) {
        results.push({ url: article.fullurl, title: article.title, publisher: "Wikipedia", text: article.extract });
      }
    }
    return results;
  }
}
