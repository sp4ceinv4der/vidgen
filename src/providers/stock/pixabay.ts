// https://pixabay.com/api/docs/
import { getJson, type StockItem, type StockKind, type StockProvider } from "./types.ts";

interface Rendition {
  url: string;
  width: number;
  height: number;
  thumbnail: string;
}

interface Videos {
  hits?: {
    pageURL: string;
    tags: string;
    duration: number;
    user: string;
    videos: Partial<Record<"large" | "medium" | "small", Rendition>>;
  }[];
}

interface Photos {
  hits?: {
    pageURL: string;
    tags: string;
    user: string;
    webformatURL: string;
    largeImageURL: string;
    imageWidth: number;
    imageHeight: number;
  }[];
}

export class PixabaySearch implements StockProvider {
  readonly id = "pixabay";
  readonly name = "Pixabay";
  readonly keyVariable = "PIXABAY_API_KEY";
  private readonly apiKey: () => string | undefined;
  private readonly fetcher: typeof fetch;

  constructor(options: { apiKey: () => string | undefined; fetcher?: typeof fetch }) {
    this.apiKey = options.apiKey;
    this.fetcher = options.fetcher ?? fetch;
  }

  ready(): boolean {
    return Boolean(this.apiKey());
  }

  async search(query: string, kind: StockKind, signal?: AbortSignal): Promise<StockItem[]> {
    const url = new URL(kind === "video" ? "https://pixabay.com/api/videos/" : "https://pixabay.com/api/");
    url.search = new URLSearchParams({
      key: this.apiKey() ?? "",
      q: query.slice(0, 100),
      per_page: "10",
      safesearch: "true",
      ...(kind === "image" && { image_type: "photo", orientation: "horizontal" }),
    }).toString();
    const common = { provider: this.id, kind, origin: "stock", licence: "pixabay" } as const;

    if (kind === "image") {
      const { hits = [] } = await getJson<Photos>(this.fetcher, this.name, url, {}, signal);
      return hits.map((hit) => ({
        ...common,
        pageUrl: hit.pageURL,
        fileUrl: hit.largeImageURL,
        previewUrl: hit.webformatURL,
        title: hit.tags,
        width: hit.imageWidth,
        height: hit.imageHeight,
        credit: `Image: ${hit.user} / Pixabay`,
      }));
    }

    const { hits = [] } = await getJson<Videos>(this.fetcher, this.name, url, {}, signal);
    return hits.flatMap((hit) => {
      // The smallest rendition that fills a 1080p frame; failing that, one that fills 720p.
      const { medium, large, small } = hit.videos;
      const file =
        [medium, large].find((r) => r?.url && r.width >= 1920) ?? [large, medium, small].find((r) => r?.url && r.width >= 1280);
      const any = file ?? hit.videos.large ?? hit.videos.medium;
      if (!any?.url) return [];
      return [
        {
          ...common,
          pageUrl: hit.pageURL,
          fileUrl: any.url,
          previewUrl: any.thumbnail,
          title: hit.tags,
          width: any.width,
          height: any.height,
          durationSeconds: hit.duration,
          credit: `Video: ${hit.user} / Pixabay`,
        },
      ];
    });
  }
}
