// The one way to call a language model: settings choose it, the budget is held first,
// and every call is recorded with its tokens and cost.
import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { aiCalls, settings } from "../db/schema.ts";
import { NonRetryableError } from "../jobs/worker.ts";
import { BudgetExceededError, reserveAiCall } from "../pricing/budget.ts";
import { tokenCost, tokenPrices, type PriceBook } from "../pricing/pricing.ts";
import { EFFORTS, LlmError, type LlmImage, type LlmRegistry, type LlmUsage } from "../providers/llm/types.ts";
import type { Credentials } from "./credentials.ts";

export interface LlmDeps {
  db: Db;
  prices: PriceBook;
  registry: LlmRegistry;
  credentials: Credentials;
}

export const scriptSettingsSchema = z.object({
  provider: z.string().min(1),
  /** The chosen model of each provider, so switching back keeps the choice. */
  models: z.record(z.string(), z.string().trim().min(1)),
  effort: z.enum(EFFORTS),
  temperature: z.number().min(0).max(1).optional(),
});

export type ScriptSettings = z.infer<typeof scriptSettingsSchema>;

// The owner's choice: Sonnet 5.5 at medium effort, whichever way Claude is run.
const DEFAULTS: ScriptSettings = {
  provider: "anthropic",
  models: { anthropic: "claude-sonnet-5-5", "claude-code": "claude-sonnet-5-5" },
  effort: "medium",
};

export function getScriptSettings(db: Db): ScriptSettings {
  const row = db.select().from(settings).where(eq(settings.key, "scriptwriting")).get();
  return row ? scriptSettingsSchema.parse(row.value) : DEFAULTS;
}

export function setScriptSettings(deps: LlmDeps, value: ScriptSettings): ScriptSettings {
  const parsed = scriptSettingsSchema.parse(value);
  deps.registry.get(parsed.provider);
  deps.db
    .insert(settings)
    .values({ key: "scriptwriting", value: parsed })
    .onConflictDoUpdate({ target: settings.key, set: { value: parsed } })
    .run();
  return parsed;
}

/** The provider and model to use: an explicit choice wins over the settings, which stay as they are. */
export function selectModel(deps: LlmDeps, choice: { provider?: string; model?: string } = {}) {
  const current = getScriptSettings(deps.db);
  const provider = deps.registry.get(choice.provider ?? current.provider);
  const model = choice.model ?? current.models[provider.id] ?? provider.models[0]!.id;
  return { provider, model, effort: current.effort, temperature: current.temperature };
}

// Deliberately low characters-per-token, so the amount held is not too small.
const tokensIn = (characters: number) => Math.ceil(characters / 3);
/** Generous cost of one preview-sized picture. */
const TOKENS_PER_IMAGE = 1_600;

/** Most a call can cost. Zero for subscriptions; undefined when the model has no price. */
export function estimateCall(
  deps: LlmDeps,
  call: { provider?: string; model?: string; inputCharacters: number; maxOutputTokens: number; images?: number },
): number | undefined {
  const { provider, model } = selectModel(deps, call);
  if (provider.billing === "subscription") return 0;
  const price = tokenPrices(deps.prices, provider.id, model);
  return (
    price &&
    tokenCost(price, {
      inputTokens: tokensIn(call.inputCharacters) + (call.images ?? 0) * TOKENS_PER_IMAGE,
      outputTokens: call.maxOutputTokens,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    })
  );
}

/** For showing a price: a configured provider that cannot be used must not break the page. */
export function priceOrNull(estimate: () => number | undefined): number | null {
  try {
    return estimate() ?? null;
  } catch {
    return null;
  }
}

export async function callModel<T>(
  deps: LlmDeps,
  call: {
    purpose: string;
    projectId?: string;
    provider?: string;
    model?: string;
    system: string;
    prompt: string;
    images?: LlmImage[];
    schema: z.ZodType<T>;
    maxOutputTokens: number;
    signal?: AbortSignal;
  },
) {
  const { provider, model, effort, temperature } = selectModel(deps, call);
  const estimate = estimateCall(deps, {
    provider: provider.id,
    model,
    inputCharacters: call.system.length + call.prompt.length,
    maxOutputTokens: call.maxOutputTokens,
    images: call.images?.length,
  });
  if (estimate === undefined) {
    throw new LlmError(`No price for ${provider.id} ${model} in config/pricing.json.`, { billed: "no" });
  }
  const id = randomUUID();
  const { warning } = reserveAiCall(deps.db, {
    id,
    projectId: call.projectId,
    provider: provider.id,
    model,
    purpose: call.purpose,
    billing: provider.billing,
    estimatedMicros: estimate,
  });

  const record = (values: Partial<typeof aiCalls.$inferInsert>) =>
    deps.db.update(aiCalls).set({ ...values, completedAt: Date.now() }).where(eq(aiCalls.id, id)).run();
  const costOf = (usage: LlmUsage, answeredBy: string) => {
    if (provider.billing === "subscription") return 0;
    const price = tokenPrices(deps.prices, provider.id, answeredBy) ?? tokenPrices(deps.prices, provider.id, model)!;
    return tokenCost(price, usage);
  };

  try {
    const result = await provider.generate({
      model,
      effort,
      temperature: provider.supportsTemperature ? temperature : undefined,
      system: call.system,
      prompt: call.prompt,
      images: call.images,
      schema: call.schema,
      maxOutputTokens: call.maxOutputTokens,
      signal: call.signal,
    });
    const actualMicros = costOf(result.usage, result.model);
    record({ status: "succeeded", model: result.model, ...result.usage, actualMicros });
    return { ...result, callId: id, provider: provider.id, costMicros: actualMicros, warning };
  } catch (error) {
    const known = error instanceof LlmError ? error : undefined;
    const message = error instanceof Error ? error.message : String(error);
    if (known?.billed === "no") {
      record({ status: "failed", reservedMicros: 0, actualMicros: 0, error: message });
    } else if (known?.billed === "yes" && known.usage) {
      const actualMicros = costOf(known.usage, known.model ?? model);
      record({ status: "failed", ...known.usage, actualMicros, error: message });
    } else {
      // Possibly billed: keep holding the money until a person looks.
      record({ status: "needs_review", error: message });
    }
    throw error;
  }
}

/**
 * A call made by a background job. If an earlier paid attempt at the same step may have been
 * charged, it is not sent again until the owner asks (`approvedAt` is when they last did).
 */
export async function callStep<T>(
  deps: LlmDeps,
  call: Parameters<typeof callModel<T>>[1] & { approvedAt?: number },
): Promise<T> {
  const unsettled = deps.db
    .select()
    .from(aiCalls)
    .where(
      and(
        eq(aiCalls.purpose, call.purpose),
        eq(aiCalls.billing, "per_token"),
        inArray(aiCalls.status, ["reserved", "needs_review"]),
        gt(aiCalls.createdAt, call.approvedAt ?? 0),
      ),
    )
    .get();
  if (unsettled) {
    throw new NonRetryableError("An earlier paid call for this step may have been charged. Choose Try again to repeat it.");
  }
  try {
    return (await callModel(deps, call)).data;
  } catch (error) {
    if (error instanceof LlmError && error.retryable && error.billed === "no") throw error;
    if (error instanceof LlmError || error instanceof BudgetExceededError) throw new NonRetryableError(error.message);
    throw error;
  }
}
