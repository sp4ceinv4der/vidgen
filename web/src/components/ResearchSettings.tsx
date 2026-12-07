import { t } from "../lib/i18n.ts";
import { useState } from "react";
import type { CheckResult, ResearchSettingsInfo } from "../../../src/server/contract.ts";
import { send } from "../lib/send.ts";
import { useResource } from "../lib/useResource.ts";

export function ResearchSettings() {
  const { data, error, reload } = useResource<ResearchSettingsInfo>("/settings/research");
  const [contact, setContact] = useState<string>();
  const [key, setKey] = useState("");
  const [notice, setNotice] = useState<CheckResult>();

  if (!data) return <p className={error ? "banner" : "muted"}>{error ?? t("Loading settings…")}</p>;

  async function change(method: "PUT" | "DELETE", path: string, body: object | undefined, message: string) {
    try {
      await send(method, path, body);
      setKey("");
      setNotice({ ok: true, message });
    } catch (failure) {
      setNotice({ ok: false, message: (failure as Error).message });
    }
    await reload();
  }

  return (
    <section className="panel form">
      <h2>{t("Research")}</h2>
      <small>
        {t("Searches: {list}.", { list: data.providers.map((p) => `${p.name}${p.ready ? "" : ` (${t("off, no key")})`}`).join(", ") })}
      </small>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void change("PUT", "/settings/research/tavily-key", { apiKey: key }, t("Key saved."));
        }}
      >
        <label htmlFor="tavily-key">{t("Tavily key (general web and news search)")}</label>
        <div className="actions">
          <input id="tavily-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
          <button type="submit" disabled={!key.trim()}>
            {t("Save key")}
          </button>
          {data.tavilyKeySource === "saved" && (
            <button type="button" onClick={() => void change("DELETE", "/settings/research/tavily-key", undefined, t("Key removed."))}>
              {t("Remove key")}
            </button>
          )}
        </div>
        <small>
          {data.tavilyKeySource ? t("A key is set.") : t("Without it, research uses only Wikipedia and academic abstracts.")}{" "}
          {t("Get one at tavily.com.")}
        </small>
      </form>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void change("PUT", "/settings/research", { contact: contact ?? data.contact }, t("Saved."));
        }}
      >
        <label htmlFor="contact">{t("Contact for Wikipedia")}</label>
        <div className="actions">
          <input id="contact" value={contact ?? data.contact} onChange={(e) => setContact(e.target.value)} />
          <button type="submit">{t("Save")}</button>
        </div>
        <small>{t("An email or web address, sent only to Wikipedia, which asks automated tools to say who runs them.")}</small>
      </form>

      {notice && (
        <p role="status" className={notice.ok ? "success" : "banner"}>
          {notice.message}
        </p>
      )}
    </section>
  );
}
