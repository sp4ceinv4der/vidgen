import { t } from "../lib/i18n.ts";
import type { ProductionInfo } from "../../../src/server/contract.ts";
import { costText } from "../components/CostSummary.tsx";
import { PublishingKit } from "../components/PublishingKit.tsx";
import { Thumbnails } from "../components/Thumbnails.tsx";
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
            <p className="muted">{costText(p.cost)}</p>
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
                    if (window.confirm(t("Ask the script writer's model for titles, a description, hashtags, tags and a pinned comment? It makes one model call."))) {
                      void run(() => send("POST", `/projects/${p.projectId}/publishing-ideas`));
                    }
                  }}
                >
                  {t("Write publishing kit")}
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
            <PublishingKit production={p} />
            {p.videoUrl && <Thumbnails production={p} reload={reload} />}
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
