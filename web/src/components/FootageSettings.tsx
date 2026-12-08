import { t } from "../lib/i18n.ts";
import { useState } from "react";
import type { KeyInfo, VideoLimitsInfo } from "../../../src/server/contract.ts";
import { send } from "../lib/send.ts";
import { useAction } from "../lib/useAction.ts";
import { useResource } from "../lib/useResource.ts";

export function FootageSettings() {
  const keys = useResource<KeyInfo[]>("/settings/keys");
  const limits = useResource<VideoLimitsInfo>("/settings/video");
  const { busy, failure, run } = useAction(async () => {
    await keys.reload();
    await limits.reload();
  });
  const [entered, setEntered] = useState<Record<string, string>>({});
  const [edited, setEdited] = useState<Partial<VideoLimitsInfo>>({});

  if (!keys.data || !limits.data) return <p className="muted">{t("Loading settings…")}</p>;
  const value = { ...limits.data, ...edited };

  return (
    <section className="panel form">
      <h2>{t("Footage and generated clips")}</h2>
      <small>{t("Wikimedia Commons, NASA and the Library of Congress are always searched and need no key.")}</small>
      {keys.data.map((key) => (
        <form
          key={key.id}
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await send("PUT", `/settings/keys/${key.id}`, { apiKey: entered[key.id] });
              setEntered((all) => ({ ...all, [key.id]: "" }));
            });
          }}
        >
          <label htmlFor={`key-${key.id}`}>{key.name}</label>
          <div className="actions">
            <input
              id={`key-${key.id}`}
              type="password"
              autoComplete="off"
              value={entered[key.id] ?? ""}
              onChange={(e) => setEntered((all) => ({ ...all, [key.id]: e.target.value }))}
            />
            <button type="submit" disabled={busy || !entered[key.id]?.trim()}>
              {t("Save key")}
            </button>
            {key.source === "saved" && (
              <button type="button" disabled={busy} onClick={() => void run(() => send("DELETE", `/settings/keys/${key.id}`))}>
                {t("Remove key")}
              </button>
            )}
          </div>
          <small>
            {key.source ? t("A key is set.") : t("No key.")} {t(key.use)}.
          </small>
        </form>
      ))}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await send("PUT", "/settings/video", value);
            setEdited({});
          });
        }}
      >
        <div className="fields">
          <label>
            {t("Generated video per documentary (USD)")}
            <input
              type="number"
              min="0"
              step="0.5"
              value={value.maxUsdPerProject}
              onChange={(e) => setEdited({ ...edited, maxUsdPerProject: Number(e.target.value) })}
            />
          </label>
          <label>
            {t("Generated clips per documentary")}
            <input
              type="number"
              min="0"
              step="1"
              value={value.maxApprovedClipsPerProject}
              onChange={(e) => setEdited({ ...edited, maxApprovedClipsPerProject: Number(e.target.value) })}
            />
          </label>
        </div>
        <div className="actions">
          <button type="submit" disabled={busy}>
            {t("Save limits")}
          </button>
        </div>
      </form>
      {failure && (
        <p className="banner" role="alert">
          {failure}
        </p>
      )}
    </section>
  );
}
