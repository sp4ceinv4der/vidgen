import { t } from "../lib/i18n.ts";
export function ProjectTabs({ id, current }: { id: string; current: "script" | "scenes" }) {
  return (
    <nav className="tabs" aria-label="Documentary">
      <a href={`#/project/${id}`} aria-current={current === "script" ? "page" : undefined}>
        {t("1. Script")}
      </a>
      <a href={`#/project/${id}/scenes`} aria-current={current === "scenes" ? "page" : undefined}>
        {t("2. Scenes and video")}
      </a>
    </nav>
  );
}
