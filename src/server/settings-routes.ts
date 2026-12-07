import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getBudgetSettings, monthlySpend, setBudgetSettings } from "../pricing/budget.ts";
import type { LlmProvider } from "../providers/llm/types.ts";
import { getScriptSettings, selectModel, setScriptSettings, scriptSettingsSchema, type LlmDeps } from "../services/llm.ts";
import { API, type BudgetInfo, type ProviderInfo } from "./contract.ts";

const idParams = z.object({ id: z.string() });
const keyBody = z.object({ apiKey: z.string().trim().regex(/^\S{8,400}$/, "That does not look like an API key") });
const budgetBody = z.object({
  monthlyLimitUsd: z.number().nonnegative(),
  warnAtFraction: z.number().min(0).max(1),
});

export function settingsRoutes(server: FastifyInstance, llm: LlmDeps): void {
  const describe = (provider: LlmProvider): ProviderInfo => ({
    id: provider.id,
    name: provider.name,
    billing: provider.billing,
    models: provider.models,
    supportsTemperature: provider.supportsTemperature,
    needsKey: provider.keyVariable !== undefined,
    keySource: provider.keyVariable ? llm.credentials.source(provider.id, provider.keyVariable) : null,
  });
  const provider = (params: unknown) => llm.registry.get(idParams.parse(params).id);

  server.get(`${API}/providers`, async () => llm.registry.list().map(describe));
  server.get(`${API}/providers/:id`, async (request) => describe(provider(request.params)));

  server.post(`${API}/providers/:id/test`, async (request) => {
    const chosen = provider(request.params);
    return chosen.check(selectModel(llm, { provider: chosen.id }).model);
  });

  server.put(`${API}/providers/:id/credential`, async (request) => {
    const chosen = provider(request.params);
    if (!chosen.keyVariable) throw new Error(`${chosen.name} does not use an API key`);
    llm.credentials.set(chosen.id, keyBody.parse(request.body).apiKey);
    return describe(chosen);
  });

  server.delete(`${API}/providers/:id/credential`, async (request) => {
    const chosen = provider(request.params);
    llm.credentials.remove(chosen.id);
    return describe(chosen);
  });

  server.get(`${API}/settings/scriptwriting`, async () => getScriptSettings(llm.db));
  server.put(`${API}/settings/scriptwriting`, async (request) =>
    setScriptSettings(llm, scriptSettingsSchema.parse(request.body)),
  );

  const budget = (): BudgetInfo => ({
    ...getBudgetSettings(llm.db),
    spentMicros: monthlySpend(llm.db, Date.now(), false),
  });
  server.get(`${API}/settings/budget`, async () => budget());
  server.put(`${API}/settings/budget`, async (request) => {
    setBudgetSettings(llm.db, budgetBody.parse(request.body));
    return budget();
  });
}
