// NASA Image and Video Library: no key. NASA's own material is generally free of US copyright
// (https://www.nasa.gov/nasa-brand-center/images-and-media/); items credited to anyone else, or
// mentioning copyright, are left out.
// https://images.nasa.gov/docs/images.nasa.gov_api_docs.pdf
import { getJson, type StockItem, type StockKind, type StockProvider } from "./types.ts";

interface Link {
  href: string;
  rel?: string;
  render?: string;
  width?: number;
  height?: number;
}

interface Data {
  nasa_id: string;
  title: string;
  description?: string;
  center?: string;
  photographer?: string;
  secondary_creator?: string;
}

interface Search {
  collection?: { items?: { href: string; data?: Data[]; links?: Link[] }[] };
}

/** As for Commons: longer files are mostly whole programmes, large and opening on titles. */
const LONGEST_SECONDS = 120;
/** Each video needs two further requests, so only the first few are looked at. */
const VIDEOS = 5;
/** Wider pictures are far larger than a 1080p frame needs. */
const WIDEST = 4096;

const secure = (address: string) => encodeURI(decodeURI(address.replace(/^http:/, "https:")));

function ownWork(data: Data): boolean {
  if (/©|\(c\)|copyright/i.test(`${data.title} ${data.description ?? ""}`)) return false;
  return [data.photographer, data.secondary_creator].every((who) => !who || /\bNASA\b/i.test(who));
}

/** ExifTool writes "12.34 s" for short films and "0:01:05" for longer ones. */
export function exifSeconds(value: unknown): number | undefined {
  const text = String(value ?? "").trim();
  const short = /^([\d.]+)\s*s\b/.exec(text);
  if (short) return Number(short[1]);
  if (!/^\d+(:\d+){1,2}\b/.test(text)) return undefined;
  return text.split(" ")[0]!.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

export class NasaSearch implements StockProvider {
  readonly id = "nasa";
  readonly name = "NASA";
  private readonly fetcher: typeof fetch;

  constructor(options: { fetcher?: typeof fetch } = {}) {
    this.fetcher = options.fetcher ?? fetch;
  }

  ready(): boolean {
    return true;
  }

  async search(query: string, kind: StockKind, signal?: AbortSignal): Promise<StockItem[]> {
    const url = new URL("https://images-api.nasa.gov/search");
    url.search = new URLSearchParams({ q: query, media_type: kind, page_size: "12" }).toString();
    const reply = await getJson<Search>(this.fetcher, this.name, url, {}, signal);
    const found = (reply.collection?.items ?? []).flatMap((item) => {
      const data = item.data?.[0];
      return data && ownWork(data) ? [{ ...item, data }] : [];
    });

    const common = (data: Data) => ({
      provider: this.id,
      kind,
      pageUrl: `https://images.nasa.gov/details/${encodeURIComponent(data.nasa_id)}`,
      title: data.title,
      origin: "archival" as const,
      licence: "nasa" as const,
      credit: data.center ? `NASA/${data.center}` : "NASA",
    });

    if (kind === "image") {
      return found.flatMap(({ data, links = [] }): StockItem[] => {
        const pictures = links
          .filter((l) => l.width && l.height && /\.(jpe?g|png)$/i.test(l.href))
          .sort((a, b) => a.width! - b.width!);
        const file = pictures.filter((l) => l.width! <= WIDEST).at(-1);
        if (!file) return [];
        const preview = pictures.find((l) => l.rel === "preview") ?? pictures[0]!;
        return [{ ...common(data), fileUrl: secure(file.href), previewUrl: secure(preview.href), width: file.width!, height: file.height! }];
      });
    }

    const videos = await Promise.all(
      found.slice(0, VIDEOS).map(async ({ href, data, links = [] }): Promise<StockItem[]> => {
        try {
          const files = await getJson<string[]>(this.fetcher, this.name, new URL(secure(href)), {}, signal);
          const metadata = files.find((f) => f.endsWith("/metadata.json"));
          const preview = links.find((l) => l.render === "image" || /\.jpg$/i.test(l.href));
          if (!metadata || !preview) return [];
          const info = await getJson<Record<string, unknown>>(this.fetcher, this.name, new URL(secure(metadata)), {}, signal);
          const seconds = exifSeconds(info["QuickTime:Duration"]);
          const width = Number(info["QuickTime:ImageWidth"]);
          const height = Number(info["QuickTime:ImageHeight"]);
          if (!seconds || seconds > LONGEST_SECONDS || !width || !height) return [];
          // The original may be a huge master; the smaller renditions fill the frame.
          const rendition = ([["~large.mp4", 1920], ["~medium.mp4", 1280], ["~orig.mp4", width]] as const).find(
            ([ending]) => files.some((f) => f.endsWith(ending)),
          );
          if (!rendition) return [];
          const [ending, widest] = rendition;
          const scaled = Math.min(width, widest);
          return [
            {
              ...common(data),
              fileUrl: secure(files.find((f) => f.endsWith(ending))!),
              previewUrl: secure(preview.href),
              width: scaled,
              height: Math.round((height * scaled) / width),
              durationSeconds: seconds,
            },
          ];
        } catch (error) {
          // One broken record must not lose the rest.
          if (signal?.aborted) throw error;
          return [];
        }
      }),
    );
    return videos.flat();
  }
}
