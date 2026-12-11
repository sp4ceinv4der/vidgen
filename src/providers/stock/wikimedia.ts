// Wikimedia Commons: archival footage and pictures, no key. Only public domain, CC0 and CC BY
// results are returned; share-alike and other terms are left out.
// https://www.mediawiki.org/wiki/API:Search
import { getJson, type StockItem, type StockKind, type StockProvider } from "./types.ts";

interface Reply {
  query?: {
    pages?: Record<
      string,
      {
        title: string;
        imageinfo?: {
          url: string;
          descriptionurl: string;
          thumburl?: string;
          mime: string;
          width: number;
          height: number;
          duration?: number;
          extmetadata?: Record<string, { value: string } | undefined>;
        }[];
      }
    >;
  };
}

const plain = (html: string) =>
  html.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();

/** Longer files are mostly whole films: very large, and opening on their own titles. */
const LONGEST_SECONDS = 120;

export function commonsLicence(name: string): StockItem["licence"] | undefined {
  if (/^public domain$|^pd\b/i.test(name)) return "public-domain";
  if (/^cc0\b/i.test(name)) return "cc0";
  if (/^cc[ -]by[ -]\d/i.test(name)) return "cc-by";
  return undefined;
}

export class WikimediaSearch implements StockProvider {
  readonly id = "wikimedia";
  readonly name = "Wikimedia Commons";
  private readonly contact: () => string | undefined;
  private readonly fetcher: typeof fetch;

  constructor(options: { contact?: () => string | undefined; fetcher?: typeof fetch } = {}) {
    this.contact = options.contact ?? (() => undefined);
    this.fetcher = options.fetcher ?? fetch;
  }

  ready(): boolean {
    return true;
  }

  async search(query: string, kind: StockKind, signal?: AbortSignal): Promise<StockItem[]> {
    // Logos are mostly vector drawings: those are searched too, and used as the PNG Commons draws.
    const logos = kind === "image" && /\blogo\b/i.test(query);
    const url = new URL("https://commons.wikimedia.org/w/api.php");
    url.search = new URLSearchParams({
      action: "query",
      format: "json",
      generator: "search",
      gsrsearch: `filetype:${kind === "video" ? "video" : logos ? "bitmap|drawing" : "bitmap"} ${query}`,
      gsrnamespace: "6",
      gsrlimit: "15",
      prop: "imageinfo",
      iiprop: "url|mime|size|extmetadata",
      // Commons serves a fixed set of thumbnail widths.
      iiurlwidth: kind === "video" ? "500" : logos ? "1000" : "1920",
    }).toString();
    const contact = this.contact();
    const agent = `documentary-platform/0.1${contact ? ` (${contact})` : ""}`;
    const reply = await getJson<Reply>(this.fetcher, this.name, url, { "user-agent": agent }, signal);

    return Object.values(reply.query?.pages ?? {}).flatMap((page): StockItem[] => {
      const info = page.imageinfo?.[0];
      const meta = info?.extmetadata ?? {};
      const licence = commonsLicence(meta.LicenseShortName?.value ?? "");
      const usable = kind === "video" ? /^video\/(webm|mp4)$/ : logos ? /^image\/(jpeg|png|svg\+xml)$/ : /^image\/(jpeg|png)$/;
      if (!info || !licence || !usable.test(info.mime) || !info.thumburl) return [];
      if ((info.duration ?? 0) > LONGEST_SECONDS) return [];
      const author = plain(meta.Artist?.value ?? "").slice(0, 80) || "Unknown author";
      const terms = meta.LicenseShortName!.value;
      return [
        {
          provider: this.id,
          kind,
          pageUrl: info.descriptionurl,
          // A scaled copy of a photograph is enough for the frame and far smaller than a scan.
          fileUrl: kind === "image" && (info.mime === "image/svg+xml" || info.width > 1920) ? info.thumburl : info.url,
          previewUrl: kind === "image" ? info.thumburl.replace(/\/\d+px-/, "/500px-") : info.thumburl,
          title: plain(meta.ImageDescription?.value ?? "").slice(0, 200) || page.title.replace(/^File:/, ""),
          width: info.width,
          height: info.height,
          durationSeconds: info.duration,
          origin: "archival",
          licence,
          credit: `${author}, ${terms}, via Wikimedia Commons`,
        },
      ];
    });
  }
}
