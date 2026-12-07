import { t } from "../lib/i18n.ts";
import { useState } from "react";
import type { ProductionInfo } from "../../../src/server/contract.ts";
import { PageHeader } from "../components/PageHeader.tsx";
import { date } from "../lib/format.ts";
import { send } from "../lib/send.ts";
import { useAction } from "../lib/useAction.ts";
import { useResource } from "../lib/useResource.ts";

export function Production() {
  const { data, error, reload } = useResource<ProductionInfo[]>("/production");
  const { busy, failure, run } = useAction(reload);

  return (
    <>
      <PageHeader title={t("Production")} description={t("What is running, what failed and what to do about it.")} />
      {(failure ?? error) && (
        <p className="banner" role="alert">
          {failure ?? error}
        </p>
      )}
      {data?.length === 0 && (
        <section className="panel empty">
          <h2>{t("Nothing has been produced yet")}</h2>
          <p>{t("Approve a script, plan its scenes and choose Produce video.")}</p>
        </section>
      )}
      {data?.map((p) => {
        const active = p.status === "queued" || p.status === "running";
        const act = (action: "cancel" | "resume") => void run(() => send("POST", `/production/${p.jobId}/${action}`));
        return (
          <section key={p.jobId} className="panel progress">
            <h2>
              <a href={`#/project/${p.projectId}/scenes`}>{p.title}</a>
            </h2>
            <p className="muted">
              {active ? t("In production") : p.status === "succeeded" ? t("Finished") : p.status === "failed" ? t("Stopped") : t("Cancelled")}
              , {p.width}x{p.height}, {t("{fps} fps, updated {date}", { fps: p.fps, date: date(p.updatedAt) })}
            </p>
            {(
              [
                [t("Narration"), p.narrated],
                [t("Scene animations"), p.rendered],
                [t("Assembly"), p.segments],
              ] as const
            ).map(([label, done]) => (
              <label key={label} className="step">
                <span>
                  {label}: {t("{done} of {total}", { done: done, total: p.total })}
                </span>
                <progress value={done} max={p.total} />
              </label>
            ))}
            {p.failures.map((message) => (
              <p key={message} className="banner" role="alert">
                {message}
              </p>
            ))}
            {p.videoUrl && <video src={p.videoUrl} controls preload="metadata" />}
            <div className="actions">
              {active && (
                <button disabled={busy} onClick={() => act("cancel")}>
                  {t("Cancel production")}
                </button>
              )}
              {(p.status === "failed" || p.status === "cancelled") && (
                <button className="primary" disabled={busy} onClick={() => act("resume")}>
                  {t("Resume")}
                </button>
              )}
              {p.descriptionUrl && (
                <a href={p.descriptionUrl} download>
                  {t("Download description")}
                </a>
              )}
              {p.videoUrl && (
                <button
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(t("Ask the script writer's model for titles, thumbnail ideas and a pinned comment? It makes one model call."))) {
                      void run(() => send("POST", `/projects/${p.projectId}/publishing-ideas`));
                    }
                  }}
                >
                  {t("Suggest titles")}
                </button>
              )}
              {p.videoUrl && (
                <>
                  <a href={p.videoUrl} download>
                    {t("Download video")}
                  </a>
                  <a href={p.videoUrl.replace(/\.mp4$/, ".srt")} download>
                    {t("Download subtitles")}
                  </a>
                </>
              )}
            </div>
            {p.videoUrl && (
              <details open={p.quality.some((q) => q.level !== "note")}>
                <summary>{t("Quality report ({n} to check)", { n: p.quality.filter((q) => q.level !== "note").length })}</summary>
                <ul className="quality">
                  {p.quality.map((finding, i) => (
                    <li key={i} className={finding.level === "error" ? "banner" : finding.level === "warning" ? "pending" : "muted"}>
                      <strong>{t(finding.area)}:</strong> {finding.message}
                    </li>
                  ))}
                </ul>
                <p className="muted">{t("These checks cannot see the picture. Watch the video before publishing.")}</p>
              </details>
            )}
            {p.ideas && (
              <details>
                <summary>{t("Title and thumbnail ideas")}</summary>
                <ul>
                  {p.ideas.titles.map((title) => (
                    <li key={title}>{title}</li>
                  ))}
                </ul>
                <ul>
                  {p.ideas.thumbnails.map((idea) => (
                    <li key={idea.words}>
                      <strong>{idea.words}</strong>: {idea.picture}
                    </li>
                  ))}
                </ul>
                <p>{t("Pinned comment: {text}", { text: p.ideas.pinnedComment })}</p>
              </details>
            )}
            {p.videoUrl && <ThumbnailMaker production={p} reload={reload} />}
            {p.log.length > 0 && (
              <details>
                <summary>{t("Log")}</summary>
                <pre className="log">{p.log.join("\n")}</pre>
              </details>
            )}
          </section>
        );
      })}
    </>
  );
}

function ThumbnailMaker({ production: p, reload }: { production: ProductionInfo; reload: () => void }) {
  const { busy, failure, run } = useAction(reload);
  const [source, setSource] = useState("");
  const [words, setWords] = useState("");
  const picture = source || p.pictures[0]?.source;

  return (
    <details>
      <summary>{t("Thumbnail")}</summary>
      {p.pictures.length === 0 ? (
        <p className="muted">{t("This video shows no pictures or footage to make a thumbnail from.")}</p>
      ) : (
        <div className="actions">
          <select aria-label={t("Thumbnail picture")} value={picture} onChange={(e) => setSource(e.target.value)}>
            {p.pictures.map((x, i) => (
              <option key={x.source} value={x.source}>
                {i + 1}. {x.title.slice(0, 70)}
              </option>
            ))}
          </select>
          <input aria-label={t("Thumbnail words")} placeholder={t("2 to 5 words")} value={words} maxLength={40} onChange={(e) => setWords(e.target.value)} />
          <button
            disabled={busy || !words.trim()}
            onClick={() => void run(() => send("POST", `/projects/${p.projectId}/thumbnail`, { source: picture, words }))}
          >
            {t("Make thumbnail")}
          </button>
        </div>
      )}
      {failure && (
        <p className="banner" role="alert">
          {failure}
        </p>
      )}
      {p.thumbnailUrl && (
        <>
          <img className="thumbnail" src={p.thumbnailUrl} alt={t("Thumbnail")} />
          <a href={p.thumbnailUrl} download="thumbnail.jpg">
            {t("Download thumbnail")}
          </a>
        </>
      )}
    </details>
  );
}
