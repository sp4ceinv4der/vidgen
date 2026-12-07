import { estimateCost, type CostEstimate, type PriceBook } from "../pricing/pricing.ts";
import type { ProviderRegistry } from "./registry.ts";
import type { VideoGenerationProvider, VideoRequest } from "./types.ts";
import { incompatibilities } from "./validate.ts";

export interface Selection {
  provider: VideoGenerationProvider;
  model: string;
  estimate: CostEstimate;
}

/**
 * Cheapest compatible, priced model, optionally narrowed to a provider or model.
 * Quality-first selection needs benchmark scores and is not implemented yet.
 */
export async function selectModel(
  registry: ProviderRegistry,
  prices: PriceBook,
  request: VideoRequest,
  wanted: { provider?: string; model?: string } = {},
): Promise<Selection> {
  const providers = wanted.provider ? [registry.get(wanted.provider)] : registry.list().filter((p) => !p.optIn);
  const candidates: Selection[] = [];
  const rejected: string[] = [];

  for (const provider of providers) {
    const { models } = await provider.getCapabilities();
    for (const model of models) {
      if (wanted.model && model.id !== wanted.model) continue;
      const problems = incompatibilities(model, request);
      const estimate = estimateCost(prices, provider.id, model.id, request);
      if (!estimate) problems.push("no price configured");
      if (problems.length > 0 || !estimate) rejected.push(`${provider.id}/${model.id}: ${problems.join(", ")}`);
      else candidates.push({ provider, model: model.id, estimate });
    }
  }

  // Simulated providers are only chosen automatically when nothing real can serve the request.
  candidates.sort(
    (a, b) => Number(a.provider.simulated) - Number(b.provider.simulated) || a.estimate.micros - b.estimate.micros,
  );
  const best = candidates[0];
  if (!best) throw new Error(`No compatible model. ${rejected.join("; ") || "No matching model is registered"}`);
  return best;
}
