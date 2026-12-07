// A place to look things up. Add one by implementing SearchProvider and registering it in src/app.ts.

export interface Found {
  url: string;
  title: string;
  publisher: string;
  /** The retrieved text. Quotes are checked against it, so it must be what the source says. */
  text: string;
  publishedAt?: string;
}

export interface SearchProvider {
  readonly id: string;
  readonly name: string;
  /** False while something it needs, such as a key, is missing. */
  ready(): boolean;
  search(query: string, signal?: AbortSignal): Promise<Found[]>;
}

export type Fetch = typeof fetch;

export async function getJson(fetcher: Fetch, url: string, init: RequestInit = {}, signal?: AbortSignal): Promise<unknown> {
  const limit = AbortSignal.timeout(30_000);
  const response = await fetcher(url, { ...init, signal: signal ? AbortSignal.any([signal, limit]) : limit });
  if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
  return response.json();
}
