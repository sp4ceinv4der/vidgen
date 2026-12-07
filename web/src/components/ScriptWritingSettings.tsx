import { t } from "../lib/i18n.ts";
import { useState } from "react";
import type { CheckResult, ProviderInfo, ScriptSettingsInfo } from "../../../src/server/contract.ts";
import { send } from "../lib/send.ts";
import { useResource } from "../lib/useResource.ts";

export function ScriptWritingSettings() {
  const providers = useResource<ProviderInfo[]>("/providers");
  const settings = useResource<ScriptSettingsInfo>("/settings/scriptwriting");
  const [notice, setNotice] = useState<CheckResult>();
  const [busy, setBusy] = useState(false);

  const error = providers.error ?? settings.error;
  if (!providers.data || !settings.data) {
    return <p className={error ? "banner" : "muted"}>{error ?? t("Loading settings…")}</p>;
  }
  const current = settings.data;
  const provider = providers.data.find((p) => p.id === current.provider) ?? providers.data[0]!;
  const model = current.models[provider.id] ?? provider.models[0]!.id;

  async function act(action: () => Promise<CheckResult>) {
    setBusy(true);
    setNotice(undefined);
    try {
      setNotice(await action());
    } catch (failure) {
      setNotice({ ok: false, message: (failure as Error).message });
    } finally {
      providers.reload();
      settings.reload();
      setBusy(false);
    }
  }

  const save = (changes: Partial<ScriptSettingsInfo>) =>
    act(async () => {
      await send("PUT", "/settings/scriptwriting", { ...current, ...changes });
      return { ok: true, message: t("Saved.") };
    });

  return (
    <section className="panel form">
      <h2>{t("Script writing")}</h2>
      <fieldset disabled={busy}>
        <legend>{t("Written by")}</legend>
        {providers.data.map((p) => (
          <label key={p.id} className="choice">
            <input type="radio" name="provider" checked={p.id === provider.id} onChange={() => save({ provider: p.id })} />
            <span>
              <strong>{p.name}</strong>
              <small>
                {p.billing === "per_token"
                  ? t("Charged for each use, counted against your monthly budget.")
                  : t("No charge per use. Counts against your Claude plan's limits.")}
              </small>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="fields">
        <label>
          {t("Model")}
          <select
            value={model}
            disabled={busy}
            onChange={(e) => save({ models: { ...current.models, [provider.id]: e.target.value } })}
          >
            {provider.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Effort")}
          <select value={current.effort} disabled={busy} onChange={(e) => save({ effort: e.target.value as ScriptSettingsInfo["effort"] })}>
            <option value="low">{t("Low")}</option>
            <option value="medium">{t("Medium")}</option>
            <option value="high">{t("High")}</option>
            <option value="xhigh">{t("Extra high")}</option>
            <option value="max">{t("Maximum")}</option>
          </select>
        </label>
      </div>

      {provider.needsKey && <ApiKey provider={provider} busy={busy} act={act} />}

      <div className="actions">
        <button disabled={busy} onClick={() => act(() => send<CheckResult>("POST", `/providers/${provider.id}/test`))}>
          {busy ? t("Working…") : t("Test connection")}
        </button>
      </div>
      {notice && (
        <p role="status" className={notice.ok ? "success" : "banner"}>
          {notice.message}
        </p>
      )}
    </section>
  );
}

function ApiKey(props: { provider: ProviderInfo; busy: boolean; act: (action: () => Promise<CheckResult>) => void }) {
  const { provider, busy, act } = props;
  const [key, setKey] = useState("");
  const path = `/providers/${provider.id}/credential`;

  const status = {
    environment: t("A key is set in the environment and is used."),
    saved: t("A key is saved on this computer."),
    none: t("No key yet."),
  }[provider.keySource ?? "none"];

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        act(async () => {
          await send("PUT", path, { apiKey: key });
          setKey("");
          return { ok: true, message: t("Key saved. Test the connection to check it.") };
        });
      }}
    >
      <label htmlFor="api-key">{t("API key")}</label>
      <div className="actions">
        <input id="api-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
        <button type="submit" disabled={busy || !key.trim()}>
          {t("Save key")}
        </button>
        {provider.keySource === "saved" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (!window.confirm(t("Remove the saved API key from this computer?"))) return;
              act(async () => {
                await send("DELETE", path);
                return { ok: true, message: t("Key removed.") };
              });
            }}
          >
            {t("Remove key")}
          </button>
        )}
      </div>
      <small>{status} {t("It is stored in a plain file in your data folder and never shown again.")}</small>
    </form>
  );
}
