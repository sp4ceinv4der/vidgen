import type { ProjectSummary } from "../../../src/server/contract.ts";
import { NewDocumentary } from "../components/NewDocumentary.tsx";
import { PageHeader } from "../components/PageHeader.tsx";
import { StatusTag } from "../components/StatusTag.tsx";
import { date, duration } from "../lib/format.ts";
import { useResource } from "../lib/useResource.ts";

const NEEDS_YOU = ["failed", "unfinished", "script_failed", "script_ready"];

export function Documentaries() {
  const { data, error, reload } = useResource<ProjectSummary[]>("/projects");
  const attention = data?.filter((p) => NEEDS_YOU.includes(p.state)) ?? [];
  const others = data?.filter((p) => !NEEDS_YOU.includes(p.state)) ?? [];

  return (
    <>
      <PageHeader title="Documentaries" description="Start a new one, or pick up where you left off." />
      <NewDocumentary />
      {error && (
        <div className="banner" role="alert">
          Could not load your documentaries. {error} <button onClick={reload}>Try again</button>
        </div>
      )}
      {!data && !error && <p className="muted">Loading documentaries…</p>}
      {data?.length === 0 && (
        <section className="panel empty">
          <h2>No documentaries yet</h2>
          <p>Enter a theme above and the studio researches it and drafts a script.</p>
        </section>
      )}
      <ProjectList title="Needs you" projects={attention} />
      <ProjectList title="All documentaries" projects={others} />
    </>
  );
}

function ProjectList({ title, projects }: { title: string; projects: ProjectSummary[] }) {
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
                  ? `${project.wordCount} words`
                  : `${project.sceneCount} ${project.sceneCount === 1 ? "scene" : "scenes"}`}
                {project.durationSeconds !== null && `, ${duration(project.durationSeconds)}`}
              </span>
            </div>
            <time dateTime={new Date(project.updatedAt).toISOString()}>Updated {date(project.updatedAt)}</time>
          </li>
        ))}
      </ul>
    </section>
  );
}
