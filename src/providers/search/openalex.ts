// Academic works. The text available is the abstract.
import { z } from "zod";
import { getJson, type Fetch, type Found, type SearchProvider } from "./types.ts";

const works = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      doi: z.string().nullish(),
      title: z.string().nullish(),
      publication_date: z.string().nullish(),
      abstract_inverted_index: z.record(z.string(), z.array(z.number())).nullish(),
      primary_location: z
        .object({ landing_page_url: z.string().nullish(), source: z.object({ display_name: z.string().nullish() }).nullish() })
        .nullish(),
    }),
  ),
});

export class OpenAlexSearch implements SearchProvider {
  readonly id = "openalex";
  readonly name = "OpenAlex (academic)";
  private readonly fetcher: Fetch;

  constructor(options: { fetcher?: Fetch } = {}) {
    this.fetcher = options.fetcher ?? fetch;
  }

  ready(): boolean {
    return true;
  }

  async search(query: string, signal?: AbortSignal): Promise<Found[]> {
    const parameters = new URLSearchParams({
      search: query,
      per_page: "4",
      select: "id,doi,title,publication_date,abstract_inverted_index,primary_location",
      ...(process.env.OPENALEX_API_KEY && { api_key: process.env.OPENALEX_API_KEY }),
    });
    const body = works.parse(await getJson(this.fetcher, `https://api.openalex.org/works?${parameters}`, {}, signal));
    return body.results.flatMap((work) => {
      if (!work.title || !work.abstract_inverted_index) return [];
      const words: string[] = [];
      for (const [word, positions] of Object.entries(work.abstract_inverted_index)) {
        for (const position of positions) words[position] = word;
      }
      return [
        {
          url: work.doi ?? work.primary_location?.landing_page_url ?? work.id,
          title: work.title,
          publisher: work.primary_location?.source?.display_name ?? "Academic publication",
          text: words.join(" "),
          publishedAt: work.publication_date ?? undefined,
        },
      ];
    });
  }
}
