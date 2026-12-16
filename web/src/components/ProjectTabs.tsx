import { useEffect } from "react";
import type { ProductionInfo } from "../../../src/server/contract.ts";
import { t } from "../lib/i18n.ts";
import { useResource } from "../lib/useResource.ts";

/** The documentary's tabs, and under them the progress of its video while one is being made. */
export function ProjectTabs({ id, current }: { id: string; current: "script" | "scenes" | "packaging" | "editor" }) {
  return (
    <>
      <nav className="tabs" aria-label="Documentary">
        <a href={`#/project/${id}`} aria-current={current === "script" ? "page" : undefined}>
          {t("1. Script")}
        </a>
        <a href={`#/project/${id}/scenes`} aria-current={current === "scenes" ? "page" : undefined}>
          {t("2. Scenes and video")}
        </a>
        <a href={`#/project/${id}/thumbnails`} aria-current={current === "packaging" ? "page" : undefined}>
          {t("3. Thumbnails and titles")}
        </a>
        <a href={`#/project/${id}/editor`} aria-current={current === "editor" ? "page" : undefined}>
          {t("4. Editor")}
        </a>
      </nav>
      <ProductionBar id={id} />
    </>
  );
}

function ProductionBar({ id }: { id: string }) {
  const { data, reload } = useResource<ProductionInfo[]>("/production");
  const latest = data?.find((p) => p.projectId === id);
  const active = latest?.status === "queued" || latest?.status === "running";
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(reload, 3000);
    return () => clearInterval(timer);
  }, [active, reload]);
  if (!latest || !active) return null;
  const steps = [
    [t("Narration"), latest.narrated],
    [t("Scene animations"), latest.rendered],
    [t("Assembly"), latest.segments],
  ] as const;
  const done = steps.reduce((sum, [, n]) => sum + n, 0);
  return (
    <section className="panel progress" aria-live="polite">
      <h2>
        <a href="#/production">{t("The video is being made")}</a>
      </h2>
      <progress value={done} max={Math.max(1, latest.total * 3)} aria-label={t("The video is being made")} />
      <p className="muted">
        {steps.map(([label, n]) => `${label}: ${t("{done} of {total}", { done: n, total: latest.total })}`).join(" · ")}
      </p>
    </section>
  );
}
