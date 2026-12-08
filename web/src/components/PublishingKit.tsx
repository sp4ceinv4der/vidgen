import { useState } from "react";
import type { ProductionInfo } from "../../../src/server/contract.ts";
import { t } from "../lib/i18n.ts";

function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1_500);
        })
      }
    >
      {copied ? t("Copied") : t("Copy")}
    </button>
  );
}

/** Everything to paste into YouTube Studio. */
export function PublishingKit({ production: p }: { production: ProductionInfo }) {
  const [edited, setDescription] = useState<string>();
  if (!p.ideas) return null;
  const { titles, tags, pinnedComment } = p.ideas;
  const description = edited ?? p.kitDescription ?? "";

  return (
    <details>
      <summary>{t("Publishing kit")}</summary>
      <h3>{t("Titles")}</h3>
      <ul className="copyable">
        {titles.map((title) => (
          <li key={title}>
            <span>{title}</span>
            <Copy text={title} />
          </li>
        ))}
      </ul>
      {description && (
        <div className="form">
          <h3>{t("Description")}</h3>
          <textarea aria-label={t("Description")} rows={14} value={description} onChange={(e) => setDescription(e.target.value)} />
          <div className="actions">
            <Copy text={description} />
            <span className={description.length > 5_000 ? "banner" : "muted"}>
              {t("{n} of 5000 characters. Edits are not saved.", { n: description.length })}
            </span>
          </div>
        </div>
      )}
      {tags.length > 0 && (
        <>
          <h3>{t("Tags")}</h3>
          <p>{tags.join(", ")}</p>
          <Copy text={tags.join(", ")} />
        </>
      )}
      <h3>{t("Pinned comment")}</h3>
      <p>{pinnedComment}</p>
      <Copy text={pinnedComment} />
    </details>
  );
}
