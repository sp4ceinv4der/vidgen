// Stock and archival libraries. A result states the licence it comes under; anything whose
// licence the media library would not accept is left out by the provider.

export type StockKind = "video" | "image";

export interface StockItem {
  provider: string;
  kind: StockKind;
  /** The page a person can open to check the item and its licence. */
  pageUrl: string;
  fileUrl: string;
  /** A small still, for judging and review. */
  previewUrl: string;
  title: string;
  width: number;
  height: number;
  durationSeconds?: number;
  origin: "stock" | "archival";
  licence: "public-domain" | "cc0" | "cc-by" | "pexels" | "pixabay" | "nasa" | "no-known-restrictions";
  credit: string;
}

export interface StockProvider {
  readonly id: string;
  readonly name: string;
  /** Environment variable for the API key, if the service needs one. */
  readonly keyVariable?: string;
  /** The service issues no new keys, so a missing one is not something to ask for. */
  readonly keysPaused?: boolean;
  ready(): boolean;
  search(query: string, kind: StockKind, signal?: AbortSignal): Promise<StockItem[]>;
}

export async function getJson<T>(
  fetcher: typeof fetch,
  name: string,
  url: URL,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<T> {
  const limit = AbortSignal.timeout(30_000);
  const response = await fetcher(url, { headers, signal: signal ? AbortSignal.any([signal, limit]) : limit });
  // The address is not repeated in the message: some services take the key in it.
  if (!response.ok) throw new Error(`${name} answered ${response.status}`);
  return (await response.json()) as T;
}
