import { t } from "../lib/i18n.ts";
import { useEffect, useState } from "react";
import type { EstimateInfo, ProviderInfo, ScriptSettingsInfo } from "../../../src/server/contract.ts";
import { money } from "../lib/format.ts";
import { send } from "../lib/send.ts";
import { useResource } from "../lib/useResource.ts";
import { DELIVERIES, isPaid, VOICES, type Delivery } from "../lib/voices.ts";
import { VoiceSample } from "./VoiceSample.tsx";

// The same defaults the server applies.
const DEFAULTS = {
  minutes: 25,
  chapters: 7,
  audience: "curious general viewers",
  language: "English",
  style: "Vox-style explanatory documentary",
  tone: "engaging, informative and accessible",
  detail: "balanced",
  instructions: "",
  voice: VOICES[0]!.id,
  delivery: "documentary" as Delivery,
};

export function NewDocumentary() {
  const providers = useResource<ProviderInfo[]>("/providers");
  const settings = useResource<ScriptSettingsInfo>("/settings/scriptwriting");
  const [topic, setTopic] = useState("");
  const [options, setOptions] = useState(DEFAULTS);
  const [override, setOverride] = useState<{ provider?: string; model?: string }>({});
  const [estimate, setEstimate] = useState<EstimateInfo>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const providerId = override.provider ?? settings.data?.provider;
  const provider = providers.data?.find((p) => p.id === providerId);
  const model = override.model ?? (provider && (settings.data?.models[provider.id] ?? provider.models[0]!.id));

  useEffect(() => {
    if (!providerId || !model) return;
    let current = true;
    send<EstimateInfo>("POST", "/scripts/estimate", { provider: providerId, model, chapters: options.chapters }).then(
      (result) => current && setEstimate(result),
      () => current && setEstimate(undefined),
    );
    return () => {
      current = false;
    };
  }, [providerId, model, options.chapters]);

  const set = (changes: Partial<typeof DEFAULTS>) => setOptions((previous) => ({ ...previous, ...changes }));
  const text = (key: "audience" | "language" | "style" | "tone", label: string) => (
    <label>
      {label}
      <input value={options[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );

  async function write() {
    setBusy(true);
    setError(undefined);
    try {
      const { id } = await send<{ id: string }>("POST", "/projects", { topic, ...options, provider: providerId, model });
      window.location.hash = `/project/${id}`;
    } catch (failure) {
      setError((failure as Error).message);
      setBusy(false);
    }
  }

  return (
    <form
      className="panel prompt form"
      onSubmit={(event) => {
        event.preventDefault();
        void write();
      }}
    >
      <label htmlFor="theme">{t("What should the next documentary be about?")}</label>
      <textarea
        id="theme"
        rows={2}
        maxLength={500}
        value={topic}
        onChange={(e) => setTopic(e.target.value)}
        placeholder={t("A theme for your next video")}
      />

      <details>
        <summary>
          {t("Options: {minutes} minutes, {chapters} chapters, voice: {voice}", { minutes: options.minutes, chapters: options.chapters, voice: VOICES.find((v) => v.id === options.voice)!.label.split(":")[0]! })}{provider && `, ${provider.name}`}
        </summary>
        <div className="fields">
          <label>
            {t("Minutes")}
            <input type="number" min={2} max={40} value={options.minutes} onChange={(e) => set({ minutes: Number(e.target.value) })} />
          </label>
          <label>
            {t("Narrator voice")}
            <select value={options.voice} onChange={(e) => set({ voice: e.target.value })}>
              {VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
          {isPaid(options.voice) && (
            <label>
              {t("Delivery")}
              <select value={options.delivery} onChange={(e) => set({ delivery: e.target.value as Delivery })}>
                {DELIVERIES.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <VoiceSample voice={options.voice} delivery={options.delivery} />
          <label>
            {t("Chapters")}
            <input type="number" min={3} max={12} value={options.chapters} onChange={(e) => set({ chapters: Number(e.target.value) })} />
          </label>
          <label>
            {t("Detail")}
            <select value={options.detail} onChange={(e) => set({ detail: e.target.value })}>
              <option value="overview">{t("Overview")}</option>
              <option value="balanced">{t("Balanced")}</option>
              <option value="deep">{t("Deep")}</option>
            </select>
          </label>
          {text("language", t("Script language"))}
          {text("audience", t("Audience"))}
          {text("style", t("Style"))}
          {text("tone", t("Tone"))}
          <label>
            {t("Written by")}
            <select value={providerId ?? ""} onChange={(e) => setOverride({ provider: e.target.value })}>
              {providers.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("Model")}
            <select value={model ?? ""} onChange={(e) => setOverride({ provider: providerId, model: e.target.value })}>
              {provider?.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="wide">
            {t("Additional instructions")}
            <textarea rows={6} maxLength={6000} value={options.instructions} onChange={(e) => set({ instructions: e.target.value })} />
          </label>
        </div>
      </details>

      <div className="actions">
        <button type="submit" className="primary" disabled={busy || topic.trim().length < 3 || !provider}>
          {busy ? t("Starting…") : t("Write the script")}
        </button>
      </div>
      {estimate && <small>{cost(estimate)}</small>}
      {provider?.needsKey && !provider.keySource && (
        <p className="pending">
          {t("{name} needs an API key.", { name: provider.name })} <a href="#/settings">{t("Add it in Settings")}</a> {t("or choose another writer.")}
        </p>
      )}
      {error && (
        <p className="banner" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function cost({ billing, costMicros }: EstimateInfo): string {
  if (billing === "subscription") return t("No charge per use. It counts against your Claude plan's limits.");
  if (costMicros === null) return t("This model has no price in config/pricing.json, so it cannot be used.");
  return t("Charged to your API account: at most about {cost}, counted against your monthly budget.", { cost: money(costMicros) });
}
