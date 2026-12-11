import { useEffect } from "react";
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
  const running = data?.some((p) => p.status === "queued" || p.status === "running");
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(reload, 3000);
    return () => clearInterval(timer);
  }, [running, reload]);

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
            {p.active.map((r) => {
              const quiet = Math.round((Date.now() - r.grewAt) / 1000);
              const stuck = quiet > 120;
              return (
                <label key={r.sceneId} className="step">
                  <span>
                    {t("Scene {id}: {percent}%", { id: r.sceneId, percent: Math.round(r.fraction * 100) })}
                    {r.remainingSeconds !== null && `, ${t("about {min} min left", { min: Math.max(1, Math.round(r.remainingSeconds / 60)) })}`}
                    {`, ${t("running for {min} min", { min: Math.round((Date.now() - r.startedAt) / 60000) })}`}
                    {stuck && ` — ${t("no progress for {min} min, probably stuck: restart the app and resume", { min: Math.round(quiet / 60) })}`}
                  </span>
                  <progress value={r.fraction} max={1} className={stuck ? "stuck" : undefined} />
                </label>
              );
            })}
            {p.scenes.length > 0 && (
              <details className="scene-progress" open={active}>
                <summary>{t("Progress by scene")}</summary>
                <ul>
                  {p.scenes.map((s, i) => {
                    const drawing = p.active.find((r) => r.sceneId === s.id);
                    // Narration, drawing and assembly each count for a third.
                    const value = ((s.narrated ? 1 : 0) + (s.rendered ? 1 : (drawing?.fraction ?? 0)) + (s.assembled ? 1 : 0)) / 3;
                    const state = s.assembled
                      ? t("Done")
                      : drawing
                        ? t("Drawing {percent}%", { percent: Math.round(drawing.fraction * 100) })
                        : s.rendered
                          ? t("Drawn, waiting for assembly")
                          : s.narrated
                            ? t("Narrated, waiting to be drawn")
                            : t("Waiting for narration");
                    return (
                      <li key={s.id}>
                        <span className="muted">{i + 1}</span>
                        <span className="name" title={s.title}>{s.title}</span>
                        <progress value={value} max={1} aria-label={s.title} />
                        <span className="muted">{state}</span>
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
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
