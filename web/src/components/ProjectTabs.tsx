import { t } from "../lib/i18n.ts";
export function ProjectTabs({ id, current }: { id: string; current: "script" | "scenes" | "packaging" | "editor" }) {
  return (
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
  );
}
