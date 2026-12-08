// Library of Congress photographs and prints: no key. Rights are stated per item, so each result
// is looked up and kept only if the Library says there are no known restrictions.
// https://www.loc.gov/apis/json-and-yaml/
import { setTimeout as sleep } from "node:timers/promises";
import { getJson, type StockItem, type StockKind, type StockProvider } from "./types.ts";

interface Search {
  results?: { id?: string; title?: string; access_restricted?: boolean }[];
}

interface File {
  url?: string;
  mimetype?: string;
  width?: number;
  height?: number;
}

interface Item {
  item?: {
    rights?: unknown;
    rights_advisory?: unknown;
    rights_information?: unknown;
    contributor_names?: string[];
    access_restricted?: boolean;
  };
  resources?: { files?: (File | File[])[] }[];
}

/** The Library blocks a client for an hour above 20 requests a minute. */
const SPACING_MS = 3_200;
/** Items looked up per search, since each costs one of those requests. */
const LOOKUPS = 3;
const WIDEST = 4096;

const FREE = /no known (copyright )?restrictions/i;

const secure = (address: string) => (address.startsWith("//") ? `https:${address}` : address.replace(/^http:/, "https:"));

export class LibraryOfCongressSearch implements StockProvider {
  readonly id = "loc";
  readonly name = "Library of Congress";
  private readonly fetcher: typeof fetch;
  private readonly spacingMs: number;
  private readonly contact: () => string | undefined;
  private next = 0;

  constructor(options: { contact?: () => string | undefined; fetcher?: typeof fetch; spacingMs?: number } = {}) {
    this.contact = options.contact ?? (() => undefined);
    this.fetcher = options.fetcher ?? fetch;
    this.spacingMs = options.spacingMs ?? SPACING_MS;
  }

  ready(): boolean {
    return true;
  }

  private async get<T>(url: URL, signal?: AbortSignal): Promise<T> {
    const wait = Math.max(0, this.next - Date.now());
    this.next = Date.now() + wait + this.spacingMs;
    if (wait) await sleep(wait, undefined, { signal });
    const contact = this.contact();
    const agent = `documentary-platform/0.1${contact ? ` (${contact})` : ""}`;
    return getJson<T>(this.fetcher, this.name, url, { "user-agent": agent }, signal);
  }

  /** Photographs only: footage searches ask nothing of the Library. */
  async search(query: string, kind: StockKind, signal?: AbortSignal): Promise<StockItem[]> {
    if (kind !== "image") return [];
    const url = new URL("https://www.loc.gov/photos/");
    url.search = new URLSearchParams({ q: query, fo: "json", c: "10" }).toString();
    const { results = [] } = await this.get<Search>(url, signal);
    const pages = results
      .filter((r) => !r.access_restricted && /\/\/www\.loc\.gov\/item\//.test(r.id ?? ""))
      .slice(0, LOOKUPS);

    const found: StockItem[] = [];
    for (const result of pages) {
      const pageUrl = secure(result.id!);
      const address = new URL(pageUrl);
      address.search = new URLSearchParams({ fo: "json" }).toString();
      const { item, resources = [] } = await this.get<Item>(address, signal);
      const rights = [item?.rights_advisory, item?.rights_information, item?.rights].flat().join(" ");
      if (!item || item.access_restricted || !FREE.test(rights)) continue;
      const pictures = resources
        .flatMap((r) => r.files ?? [])
        .flat()
        .filter((f) => f.url && f.width && f.height && /^image\/(jpeg|png)$/.test(f.mimetype ?? ""))
        .sort((a, b) => a.width! - b.width!);
      const file = pictures.filter((f) => f.width! <= WIDEST).at(-1);
      if (!file) continue;
      const preview = pictures.find((f) => f.width! >= 400) ?? file;
      const author = item.contributor_names?.[0]?.slice(0, 80);
      found.push({
        provider: this.id,
        kind,
        pageUrl,
        fileUrl: secure(file.url!),
        previewUrl: secure(preview.url!),
        title: (result.title ?? pageUrl).slice(0, 200),
        width: file.width!,
        height: file.height!,
        origin: "archival",
        licence: "no-known-restrictions",
        credit: `${author ? `${author}, ` : ""}Library of Congress`,
      });
    }
    return found;
  }
}
