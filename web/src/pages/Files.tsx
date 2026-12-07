import { t } from "../lib/i18n.ts";
import type { ProjectFiles } from "../../../src/server/contract.ts";
import { PageHeader } from "../components/PageHeader.tsx";
import { date } from "../lib/format.ts";
import { useResource } from "../lib/useResource.ts";

const size = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(bytes / 1e3)} kB`);

export function Files() {
  const { data, error } = useResource<ProjectFiles[]>("/files");
  return (
    <>
      <PageHeader title={t("Files")} description={t("Videos, subtitles, narration, generated clips and reports.")} />
      {error && (
        <p className="banner" role="alert">
          {error}
        </p>
      )}
      {data?.length === 0 && (
        <section className="panel empty">
          <h2>{t("No files yet")}</h2>
        </section>
      )}
      {data?.map((project) => (
        <section key={project.projectId} className="panel progress">
          <h2>{project.title}</h2>
          <p className="muted">
            <code>{project.folder}</code>
          </p>
          {project.groups.map((group, i) => (
            <details key={group.name} open={i === 0}>
              <summary>
                {t(group.name)} ({group.files.length})
              </summary>
              <ul className="files">
                {group.files.map((file) => (
                  <li key={file.url}>
                    <a href={file.url} target="_blank" rel="noreferrer">
                      {file.name}
                    </a>
                    <span className="muted">
                      {size(file.bytes)}, {date(file.modifiedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </section>
      ))}
    </>
  );
}
