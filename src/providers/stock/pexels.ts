// https://www.pexels.com/api/documentation/
// New keys were paused in late 2026; keys issued earlier still work.
import { getJson, type StockItem, type StockKind, type StockProvider } from "./types.ts";

interface Videos {
  videos?: {
    url: string;
    image: string;
    duration: number;
    user: { name: string };
    video_files: { file_type: string; width: number | null; height: number | null; link: string }[];
  }[];
}

interface Photos {
  photos?: {
    url: string;
    alt: string;
    width: number;
    height: number;
    photographer: string;
    src: { large2x: string; medium: string };
  }[];
}

/** Pexels page addresses end in a description of the item; videos have no other title. */
const titleFrom = (url: string) =>
  (url.split("/").filter(Boolean).at(-1) ?? "").replace(/-?\d+$/, "").replace(/-/g, " ");

export class PexelsSearch implements StockProvider {
  readonly id = "pexels";
  readonly name = "Pexels";
  readonly keyVariable = "PEXELS_API_KEY";
  readonly keysPaused = true;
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
    const url = new URL(kind === "video" ? "https://api.pexels.com/videos/search" : "https://api.pexels.com/v1/search");
    url.search = new URLSearchParams({ query, per_page: "10", orientation: "landscape" }).toString();
    const headers = { authorization: this.apiKey() ?? "" };
    const common = { provider: this.id, kind, origin: "stock", licence: "pexels" } as const;

    if (kind === "image") {
      const { photos = [] } = await getJson<Photos>(this.fetcher, this.name, url, headers, signal);
      return photos.map((photo) => ({
        ...common,
        pageUrl: photo.url,
        fileUrl: photo.src.large2x,
        previewUrl: photo.src.medium,
        title: photo.alt || titleFrom(photo.url),
        width: photo.width,
        height: photo.height,
        credit: `Photo: ${photo.photographer} / Pexels`,
      }));
    }

    const { videos = [] } = await getJson<Videos>(this.fetcher, this.name, url, headers, signal);
    return videos.flatMap((video) => {
      // The smallest file that fills a 1080p frame, or else the largest there is.
      const files = video.video_files
        .filter((f) => f.file_type === "video/mp4" && f.width && f.height)
        .sort((a, b) => a.width! - b.width!);
      const file = files.find((f) => f.width! >= 1920) ?? files.at(-1);
      if (!file) return [];
      return [
        {
          ...common,
          pageUrl: video.url,
          fileUrl: file.link,
          previewUrl: `${video.image.split("?")[0]}?auto=compress&cs=tinysrgb&w=480`,
          title: titleFrom(video.url),
          width: file.width!,
          height: file.height!,
          durationSeconds: video.duration,
          credit: `Video: ${video.user.name} / Pexels`,
        },
      ];
    });
  }
}
