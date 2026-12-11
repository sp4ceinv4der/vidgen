import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ROOT_DIR } from "../paths.ts";
import type { VideoRequest } from "../providers/types.ts";

const priceSchema = z.object({
  provider: z.string(),
  model: z.string(),
  unit: z.enum(["second", "request", "input_mtok", "output_mtok", "cache_read_mtok", "cache_write_mtok", "character_mtok", "image"]),
  price: z.number().nonnegative(),
  resolution: z.string().optional(),
  currency: z.literal("USD"),
  effectiveDate: z.iso.date(),
  source: z.string(),
  verifiedOn: z.iso.date(),
});

const priceBookSchema = z.object({ prices: z.array(priceSchema) });

export type Price = z.infer<typeof priceSchema>;
export type PriceBook = Price[];

export interface CostEstimate {
  micros: number;
  price: Price;
}

export const MICROS_PER_USD = 1_000_000;

export function toMicros(usd: number): number {
  return Math.round(usd * MICROS_PER_USD);
}

export function formatUsd(micros: number): string {
  return `$${(micros / MICROS_PER_USD).toFixed(2)}`;
}

export function loadPriceBook(file = path.join(ROOT_DIR, "config", "pricing.json")): PriceBook {
  return priceBookSchema.parse(JSON.parse(readFileSync(file, "utf8"))).prices;
}

/** Uses the latest price already in effect. A price with a resolution applies only to that resolution. */
export function estimateCost(
  prices: PriceBook,
  provider: string,
  model: string,
  request: VideoRequest,
  today = new Date().toISOString().slice(0, 10),
): CostEstimate | undefined {
  const price = prices
    .filter(
      (p) =>
        p.provider === provider &&
        p.model === model &&
        p.effectiveDate <= today &&
        (p.resolution === undefined || p.resolution === request.resolution),
    )
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))[0];
  if (!price) return undefined;
  const units = price.unit === "second" ? request.durationSeconds : 1;
  return { micros: toMicros(price.price * units), price };
}

/** A price per million characters, applied to this many; undefined when there is none. */
export function characterCost(
  prices: PriceBook,
  provider: string,
  model: string,
  characters: number,
  today = new Date().toISOString().slice(0, 10),
): number | undefined {
  const price = prices
    .filter((p) => p.provider === provider && p.model === model && p.unit === "character_mtok" && p.effectiveDate <= today)
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))[0]?.price;
  return price === undefined ? undefined : Math.ceil(characters * price);
}

/** A price per image, applied to this many; undefined when there is none. */
export function imageCost(
  prices: PriceBook,
  provider: string,
  model: string,
  images: number,
  today = new Date().toISOString().slice(0, 10),
): number | undefined {
  const price = prices
    .filter((p) => p.provider === provider && p.model === model && p.unit === "image" && p.effectiveDate <= today)
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))[0]?.price;
  return price === undefined ? undefined : toMicros(price * images);
}

/** Prices per million tokens. */
export interface TokenPrices {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** The latest prices in effect, or undefined unless all four are listed. */
export function tokenPrices(
  prices: PriceBook,
  provider: string,
  model: string,
  today = new Date().toISOString().slice(0, 10),
): TokenPrices | undefined {
  const of = (unit: Price["unit"]) =>
    prices
      .filter((p) => p.provider === provider && p.model === model && p.unit === unit && p.effectiveDate <= today)
      .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))[0]?.price;
  const found = {
    input: of("input_mtok"),
    output: of("output_mtok"),
    cacheRead: of("cache_read_mtok"),
    cacheWrite: of("cache_write_mtok"),
  };
  return Object.values(found).every((v) => v !== undefined) ? (found as TokenPrices) : undefined;
}

/** A price per million tokens is the same number of micro-dollars per token. */
export function tokenCost(
  price: TokenPrices,
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number },
): number {
  return Math.round(
    usage.inputTokens * price.input +
      usage.outputTokens * price.output +
      usage.cacheReadTokens * price.cacheRead +
      usage.cacheWriteTokens * price.cacheWrite,
  );
}
