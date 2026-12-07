// Brings a stock search result into the media library, with the licence and credit it came with.
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Db } from "../db/client.ts";
import { toAbsolute } from "../paths.ts";
import type { LlmImage } from "../providers/llm/types.ts";
import type { StockItem } from "../providers/stock/types.ts";
import { addMedia, type Media } from "./library.ts";

const MAX_FILE_BYTES = 400 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 3 * 1024 * 1024;
const EXTENSIONS: Record<string, string> = {
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "image/jpeg": "jpg", "image/png": "png",
};

export interface StockDeps {
  db: Db;
  dataDir: string;
  fetcher?: typeof fetch;
}

async function get(deps: StockDeps, address: string, limitMs: number, signal?: AbortSignal) {
  if (!address.startsWith("https://")) throw new Error("The library gave no secure address");
  const limit = AbortSignal.timeout(limitMs);
  const response = await (deps.fetcher ?? fetch)(address, {
    headers: { "user-agent": "documentary-platform/0.1" },
    signal: signal ? AbortSignal.any([signal, limit]) : limit,
  });
  if (!response.ok || !response.body) throw new Error(`The download answered ${response.status}`);
  const type = (response.headers.get("content-type") ?? "").split(";")[0]!.trim();
  return { response, type };
}

export async function importStock(deps: StockDeps, item: StockItem, signal?: AbortSignal): Promise<Media> {
  const { response, type } = await get(deps, item.fileUrl, 10 * 60_000, signal);
  const extension = EXTENSIONS[type];
  if (!extension) throw new Error(`The download is ${type || "of unknown type"}, not a picture or footage`);
  const file = toAbsolute(deps.dataDir, `cache/downloads/${randomUUID()}.${extension}`);
  await mkdir(path.dirname(file), { recursive: true });
  let size = 0;
  const cap = new Transform({
    transform(chunk, _encoding, done) {
      size += chunk.length;
      done(size > MAX_FILE_BYTES ? new Error("The file is too large") : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), cap, createWriteStream(file));
    return await addMedia(deps, file, {
      origin: item.origin,
      licence: item.licence,
      credit: item.credit,
      sourceUrl: item.pageUrl,
      description: item.title.trim() || item.pageUrl,
    });
  } finally {
    await rm(file, { force: true });
  }
}

/** A preview picture for a model to look at; undefined when it cannot be fetched. */
export async function fetchPreview(deps: StockDeps, address: string, signal?: AbortSignal): Promise<LlmImage | undefined> {
  try {
    const { response, type } = await get(deps, address, 30_000, signal);
    if (type !== "image/jpeg" && type !== "image/png" && type !== "image/webp") return undefined;
    const data = Buffer.from(await response.arrayBuffer());
    return data.length > MAX_PREVIEW_BYTES ? undefined : { mediaType: type, data: data.toString("base64") };
  } catch (error) {
    if (signal?.aborted) throw error;
    return undefined;
  }
}
