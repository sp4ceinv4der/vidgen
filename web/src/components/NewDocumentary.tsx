import { useEffect, useState } from "react";
import type { EstimateInfo, ProviderInfo, ScriptSettingsInfo } from "../../../src/server/contract.ts";
import { money } from "../lib/format.ts";
import { send } from "../lib/send.ts";
import { useResource } from "../lib/useResource.ts";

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
      <label htmlFor="theme">What should the next documentary be about?</label>
      <textarea
        id="theme"
        rows={2}
        maxLength={500}
        value={topic}
        onChange={(e) => setTopic(e.target.value)}
        placeholder="A theme for your next video"
      />

      <details>
        <summary>
          Options: {options.minutes} minutes, {options.chapters} chapters{provider && `, ${provider.name}`}
        </summary>
        <div className="fields">
          <label>
            Minutes
            <input type="number" min={2} max={40} value={options.minutes} onChange={(e) => set({ minutes: Number(e.target.value) })} />
          </label>
          <label>
            Chapters
            <input type="number" min={3} max={12} value={options.chapters} onChange={(e) => set({ chapters: Number(e.target.value) })} />
          </label>
          <label>
            Detail
            <select value={options.detail} onChange={(e) => set({ detail: e.target.value })}>
              <option value="overview">Overview</option>
              <option value="balanced">Balanced</option>
              <option value="deep">Deep</option>
            </select>
          </label>
          {text("language", "Language")}
          {text("audience", "Audience")}
          {text("style", "Style")}
          {text("tone", "Tone")}
          <label>
            Written by
            <select value={providerId ?? ""} onChange={(e) => setOverride({ provider: e.target.value })}>
              {providers.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Model
            <select value={model ?? ""} onChange={(e) => setOverride({ provider: providerId, model: e.target.value })}>
              {provider?.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="wide">
            Additional instructions
            <textarea rows={2} maxLength={2000} value={options.instructions} onChange={(e) => set({ instructions: e.target.value })} />
          </label>
        </div>
      </details>

      <div className="actions">
        <button type="submit" className="primary" disabled={busy || topic.trim().length < 3 || !provider}>
          {busy ? "Starting…" : "Write the script"}
        </button>
      </div>
      {estimate && <small>{cost(estimate)}</small>}
      {provider?.needsKey && !provider.keySource && (
        <p className="pending">
          {provider.name} needs an API key. <a href="#/settings">Add it in Settings</a> or choose another writer.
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
  if (billing === "subscription") return "No charge per use. It counts against your Claude plan's limits.";
  if (costMicros === null) return "This model has no price in config/pricing.json, so it cannot be used.";
  return `Charged to your API account: at most about ${money(costMicros)}, counted against your monthly budget.`;
}
