import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

const data = "https://www.googleapis.com/youtube/v3/";
const query = "https://youtubeanalytics.googleapis.com/v2/reports";
const reporting = "https://youtubereporting.googleapis.com/v1/";
export type Row = Record<string, string | number | null>;
export interface Video {
  id: string;
  title: string;
  published: string;
  seconds: number;
  thumbnail: string | null;
}
interface Job { id: string; reportTypeId: string; createTime?: string; expireTime?: string }
interface Bulk { id: string; createTime: string; startTime: string; downloadUrl: string }
interface Item {
  id: string;
  snippet: { title: string; publishedAt: string; thumbnails?: { medium?: { url: string }; default?: { url: string } } };
  contentDetails: { relatedPlaylists: { uploads: string }; videoId: string; duration: string };
}

/** What YouTube says right now. A field YouTube leaves out is null, never zero. */
export interface Counters { views: number | null; likes: number | null; comments: number | null }
export interface ChannelCounters {
  id: string;
  subscribers: number | null;
  hiddenSubscribers: boolean;
  views: number | null;
  videos: number | null;
  uploads: string;
}

/** YouTube sends counts as decimal strings and omits hidden ones. */
export function count(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 && String(value).trim() !== "" ? n : null;
}

export class GoogleError extends Error {
  status: number;
  constructor(status: number) {
    super("YouTube request failed (HTTP " + status + "). Check permissions, API enablement and quota.");
    this.status = status;
  }
}

/** Closed set of endpoints. The only authenticated POST creates a read-only report subscription. */
export class YouTube {
  private token: (force?: boolean) => Promise<string>;
  private send: typeof fetch;
  /** Data API v3 requests sent by this instance. Each list call costs 1 quota unit; retries count too. */
  units = 0;

  constructor(token: (force?: boolean) => Promise<string>, send = fetch) {
    this.token = token;
    this.send = send;
  }

  private async request(url: string, body?: string) {
    let access = await this.token();
    for (let attempt = 0; ; attempt++) {
      if (url.startsWith(data)) this.units++;
      const response = await this.send(url, {
        method: body ? "POST" : "GET", body, redirect: "error", signal: AbortSignal.timeout(90_000),
        headers: { Authorization: "Bearer " + access, ...(body && { "Content-Type": "application/json" }) },
      });
      if (response.ok) return response;
      if (!attempt && response.status === 401) access = await this.token(true);
      else if (!body && attempt < 3 && (response.status === 429 || response.status >= 500)) await wait(1000 * 2 ** attempt);
      else throw new GoogleError(response.status);
    }
  }

  private async pages<T>(url: string, field: string, params: Record<string, string> = {}) {
    const result: T[] = [];
    let pageToken: string | undefined;
    do {
      const args = new URLSearchParams(params);
      if (pageToken) args.set("pageToken", pageToken);
      const page = await (await this.request(url + "?" + args)).json() as Record<string, T[]> & { nextPageToken?: string };
      result.push(...(page[field] ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return result;
  }

  async channel() {
    const channels = await this.pages<Item>(data + "channels", "items", { mine: "true", part: "snippet,contentDetails" });
    const item = channels[0];
    if (!item || channels.length !== 1) throw new Error("Authorize exactly one YouTube channel.");
    return { id: item.id, title: item.snippet.title, created: item.snippet.publishedAt, uploads: item.contentDetails.relatedPlaylists.uploads };
  }

  async videos(playlistId: string): Promise<Video[]> {
    const entries = await this.pages<Item>(data + "playlistItems", "items", { playlistId, part: "contentDetails", maxResults: "50" });
    const ids = [...new Set(entries.map((item) => item.contentDetails.videoId))];
    const videos: Video[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      const items = await this.pages<Item>(data + "videos", "items", { part: "snippet,contentDetails", id: ids.slice(i, i + 50).join(",") });
      for (const { id, snippet, contentDetails } of items) {
        const duration = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(contentDetails.duration);
        const [, days, hours, minutes, seconds] = duration ?? [];
        const thumb = snippet.thumbnails?.medium ?? snippet.thumbnails?.default;
        let thumbnail = null;
        // YouTube may replace the image behind a stable URL. Do not forward OAuth to its CDN.
        if (thumb && /^https:\/\/i[0-9]*\.ytimg\.com\//.test(thumb.url)) {
          try {
            const reply = await this.send(thumb.url, { redirect: "error", signal: AbortSignal.timeout(10_000) });
            if (reply.ok && reply.headers.get("content-type")?.startsWith("image/")) {
              thumbnail = createHash("sha256").update(new Uint8Array(await reply.arrayBuffer())).digest("hex");
            }
          } catch { /* Leave the previous fingerprint intact on a temporary CDN error. */ }
        }
        videos.push({ id, title: snippet.title, published: snippet.publishedAt, thumbnail,
          seconds: Number(days ?? 0) * 86400 + Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0) });
      }
    }
    return videos;
  }

  /**
   * Current channel counters: one channels.list call (1 quota unit) with part=statistics. contentDetails
   * rides along at no extra cost and gives the uploads playlist for discovering new videos.
   */
  async channelCounters(): Promise<ChannelCounters> {
    const items = await this.pages<{ id: string; statistics?: Record<string, unknown> & { hiddenSubscriberCount?: boolean }; contentDetails?: { relatedPlaylists?: { uploads?: string } } }>(
      data + "channels", "items", { mine: "true", part: "statistics,contentDetails", fields: "items(id,statistics,contentDetails/relatedPlaylists/uploads),nextPageToken" });
    const item = items[0];
    if (!item || items.length !== 1) throw new Error("Authorize exactly one YouTube channel.");
    const hidden = item.statistics?.hiddenSubscriberCount === true;
    return {
      id: item.id, hiddenSubscribers: hidden, subscribers: hidden ? null : count(item.statistics?.subscriberCount),
      views: count(item.statistics?.viewCount), videos: count(item.statistics?.videoCount),
      uploads: item.contentDetails?.relatedPlaylists?.uploads ?? "",
    };
  }

  /** Current view, like and comment counters. 50 ids per call, 1 quota unit per call. Absent ids are absent from the map. */
  async videoCounters(ids: string[]): Promise<Map<string, Counters>> {
    const found = new Map<string, Counters>();
    for (let i = 0; i < ids.length; i += 50) {
      const items = await this.pages<{ id: string; statistics?: Record<string, unknown> }>(data + "videos", "items", {
        part: "statistics", id: ids.slice(i, i + 50).join(","), fields: "items(id,statistics(viewCount,likeCount,commentCount)),nextPageToken" });
      for (const item of items) found.set(item.id, { views: count(item.statistics?.viewCount), likes: count(item.statistics?.likeCount), comments: count(item.statistics?.commentCount) });
    }
    return found;
  }

  /** Newest upload ids, one request (1 quota unit): enough to notice a new video between full syncs. */
  async recentUploadIds(playlistId: string): Promise<string[]> {
    const page = await (await this.request(data + "playlistItems?" + new URLSearchParams({
      playlistId, part: "contentDetails", maxResults: "50", fields: "items/contentDetails/videoId" }))).json() as { items?: { contentDetails: { videoId: string } }[] };
    return (page.items ?? []).map((item) => item.contentDetails.videoId);
  }

  async analytics(params: Record<string, string>): Promise<Row[]> {
    const rows: Row[] = [];
    const args = new URLSearchParams({ ids: "channel==MINE", maxResults: "200", ...params });
    for (;;) {
      args.set("startIndex", String(rows.length + 1));
      const page = await (await this.request(query + "?" + args)).json() as {
        columnHeaders: { name: string }[]; rows?: (number | string | null)[][];
      };
      for (const line of page.rows ?? []) {
        rows.push(Object.fromEntries(page.columnHeaders.map(({ name }, i) => [name, line[i] ?? null])));
      }
      if (params.maxResults || (page.rows?.length ?? 0) < 200) return rows;
    }
  }

  async jobs() {
    const jobs = await this.pages<Job>(reporting + "jobs", "jobs", { includeSystemManaged: "true" });
    return jobs.filter((job) => /^channel_reach_(basic|combined)_a\d+$/.test(job.reportTypeId));
  }

  async enableReach() {
    const existing = (await this.jobs()).find((j) => j.reportTypeId.startsWith("channel_reach_basic_") && !j.expireTime);
    if (existing) return existing;
    const types = await this.pages<{ id: string; systemManaged?: boolean }>(reporting + "reportTypes", "reportTypes");
    const type = types.find((t) => t.id === "channel_reach_basic_a1" && !t.systemManaged);
    if (!type) throw new Error("Reach basic is unavailable for this channel. Use youtube import.");
    const body = JSON.stringify({ reportTypeId: type.id, name: "Flibustier daily reach" });
    return await (await this.request(reporting + "jobs", body)).json() as Job;
  }

  reports(id: string) {
    return this.pages<Bulk>(reporting + "jobs/" + encodeURIComponent(id) + "/reports", "reports");
  }

  async download(url: string) {
    if (new URL(url).origin !== "https://youtubereporting.googleapis.com") throw new Error("Unexpected report download origin.");
    return (await this.request(url)).text();
  }
}
