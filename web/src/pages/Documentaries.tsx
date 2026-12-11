import { t } from "../lib/i18n.ts";
import type { ProjectSummary } from "../../../src/server/contract.ts";
import { NewDocumentary } from "../components/NewDocumentary.tsx";
import { PageHeader } from "../components/PageHeader.tsx";
import { StatusTag } from "../components/StatusTag.tsx";
import { date, duration } from "../lib/format.ts";
import { send } from "../lib/send.ts";
import { useResource } from "../lib/useResource.ts";

const NEEDS_YOU = ["failed", "unfinished", "script_failed", "script_ready", "scenes_ready"];

export function Documentaries() {
  const { data, error, reload } = useResource<ProjectSummary[]>("/projects");
  const attention = data?.filter((p) => NEEDS_YOU.includes(p.state)) ?? [];
  const others = data?.filter((p) => !NEEDS_YOU.includes(p.state)) ?? [];

  return (
    <>
      <PageHeader title={t("Documentaries")} description={t("Start a new one, or pick up where you left off.")} />
      <NewDocumentary />
      {error && (
        <div className="banner" role="alert">
          {t("Could not load your documentaries.")}{" "}{error} <button onClick={reload}>{t("Try again")}</button>
        </div>
      )}
      {!data && !error && <p className="muted">{t("Loading documentaries…")}</p>}
      {data?.length === 0 && (
        <section className="panel empty">
          <h2>{t("No documentaries yet")}</h2>
          <p>{t("Enter a theme above and the studio researches it and drafts a script.")}</p>
        </section>
      )}
      <ProjectList title={t("Needs you")} projects={attention} reload={reload} />
      <ProjectList title={t("All documentaries")} projects={others} reload={reload} />
    </>
  );
}

function ProjectList({ title, projects, reload }: { title: string; projects: ProjectSummary[]; reload: () => void }) {
  const remove = async (project: ProjectSummary) => {
    if (!window.confirm(t("Remove \"{title}\" and its files? This cannot be undone.", { title: project.title }))) return;
    try {
      await send("DELETE", `/projects/${project.id}`);
    } catch (problem) {
      const message = (problem as Error).message;
      // Paid clips are only removed after a second, explicit yes.
      if (!message.endsWith("Remove anyway?") || !window.confirm(message)) return void (message.endsWith("Remove anyway?") || window.alert(message));
      try {
        await send("DELETE", `/projects/${project.id}?force=1`);
      } catch (again) {
        return void window.alert((again as Error).message);
      }
    }
    reload();
  };
  if (projects.length === 0) return null;
  return (
    <section className="panel">
      <h2>{title}</h2>
      <ul className="projects">
        {projects.map((project) => (
          <li key={project.id}>
            <div className="name">
              <h3>{project.hasScript ? <a href={`#/project/${project.id}`}>{project.title}</a> : project.title}</h3>
              <p>{project.topic}</p>
            </div>
            <div className="facts">
              <StatusTag state={project.state} />
              <span>
                {project.sceneCount === 0 && project.wordCount !== null
                  ? t("{n} words", { n: project.wordCount })
                  : project.sceneCount === 1 ? t("1 scene") : t("{n} scenes", { n: project.sceneCount })}
                {project.durationSeconds !== null && `, ${duration(project.durationSeconds)}`}
              </span>
            </div>
            <time dateTime={new Date(project.updatedAt).toISOString()}>{t("Updated {date}", { date: date(project.updatedAt) })}</time>
            <button className="remove" onClick={() => remove(project)}>{t("Remove")}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
