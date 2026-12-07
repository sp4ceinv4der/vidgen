import { useState } from "react";
import type { Fact, ScriptPage, ScriptRunInfo, ScriptVersionInfo, SourceInfo } from "../../../src/server/contract.ts";
import { PageHeader } from "../components/PageHeader.tsx";
import { date, duration, money } from "../lib/format.ts";
import { send } from "../lib/send.ts";
import { useResource } from "../lib/useResource.ts";

export function Script({ id }: { id: string }) {
  const [chosen, setChosen] = useState<number>();
  const { data, error, reload } = useResource<ScriptPage>(
    `/projects/${id}/script${chosen === undefined ? "" : `?version=${chosen}`}`,
  );
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);

  if (!data) return <p className={error ? "banner" : "muted"}>{error ?? "Loading the script…"}</p>;
  const { project, run, version, versions, sources, usage } = data;

  async function act(action: "generate" | "retry" | "cancel") {
    setBusy(true);
    setFailure(undefined);
    try {
      await send("POST", `/projects/${id}/script/${action}`);
      if (action === "generate") setChosen(undefined);
    } catch (problem) {
      setFailure((problem as Error).message);
    }
    await reload();
    setBusy(false);
  }

  return (
    <>
      <PageHeader title={project.title} description={project.topic} />
      {failure && (
        <p className="banner" role="alert">
          {failure}
        </p>
      )}
      {run && run.status !== "done" && <Progress run={run} busy={busy} act={act} />}
      {!run && !version && <p className="muted">No script has been requested for this documentary.</p>}

      {version && (
        <>
          <section className="panel script-bar">
            <label>
              Version{" "}
              <select value={version.version} onChange={(e) => setChosen(Number(e.target.value))}>
                {versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    {v.version} ({date(v.createdAt)})
                  </option>
                ))}
              </select>
            </label>
            <span>
              {version.wordCount} words, about {duration(version.minutes * 60)}
            </span>
            <span className="muted">{version.model}</span>
            {run && run.status !== "writing" && (
              <button
                disabled={busy}
                onClick={() => {
                  if (window.confirm("Write another version with the same request? It makes new model calls.")) {
                    void act("generate");
                  }
                }}
              >
                Write a new version
              </button>
            )}
          </section>
          <p className="pending">
            Draft, not fact-checked. Each listed quote was found in its source, but whether it supports the sentence
            has not been checked. Editing, fact-checking and approval are not built yet, and nothing is produced from
            this script.
          </p>
          <Chapters version={version} sources={sources} />
        </>
      )}

      {sources.length > 0 && <Sources sources={sources} run={run} />}
      {usage.calls > 0 && (
        <p className="muted">
          {usage.calls} model calls, {usage.inputTokens.toLocaleString("en-GB")} tokens in and{" "}
          {usage.outputTokens.toLocaleString("en-GB")} out. Charged: {money(usage.costMicros)}
          {usage.heldMicros > 0 && `. Held for calls that may have been charged: ${money(usage.heldMicros)}`}.
        </p>
      )}
    </>
  );
}

function Progress(props: { run: ScriptRunInfo; busy: boolean; act: (action: "retry" | "cancel") => void }) {
  const { run, busy, act } = props;
  if (run.status === "writing") {
    // Planning, searching and outlining come before the chapters.
    const done = run.stage.startsWith("Writing") || run.stage === "Saving" ? 3 + run.chaptersDone : run.sourceCount > 0 ? 2 : 0;
    return (
      <section className="panel progress" aria-live="polite">
        <h2>{run.stage}…</h2>
        <progress value={done} max={3 + run.chaptersTotal} />
        <p className="muted">
          {run.sourceCount > 0 && `${run.sourceCount} sources found. `}This takes several minutes. You can leave this
          page; keep the studio running.
        </p>
        {run.error && <p className="pending">Trying again after: {run.error}</p>}
        <div className="actions">
          <button disabled={busy} onClick={() => act("cancel")}>
            Cancel
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="panel progress">
      <h2>{run.status === "failed" ? "Writing stopped" : "Writing cancelled"}</h2>
      {run.error && (
        <p className="banner" role="alert">
          {run.error}
        </p>
      )}
      <p className="muted">Trying again continues after the last finished step.</p>
      <div className="actions">
        <button className="primary" disabled={busy} onClick={() => act("retry")}>
          Try again
        </button>
        <a href="#/settings">Settings</a>
      </div>
    </section>
  );
}

function Chapters({ version, sources }: { version: ScriptVersionInfo; sources: SourceInfo[] }) {
  const byRef = new Map(sources.map((s) => [s.ref, s]));
  return (
    <article className="panel script">
      <p className="summary">{version.summary}</p>
      <nav aria-label="Chapters">
        {version.chapters.map((chapter, i) => (
          // A button, because the address's hash is used for pages.
          <button key={i} onClick={() => document.getElementById(`chapter-${i}`)?.scrollIntoView({ behavior: "smooth" })}>
            {i + 1}. {chapter.title}
          </button>
        ))}
      </nav>
      {version.chapters.map((chapter, i) => (
        <section key={`${version.version}-${i}`} id={`chapter-${i}`}>
          <h2>
            {i + 1}. {chapter.title}
          </h2>
          <small className="muted">{chapter.wordCount} words</small>
          {chapter.paragraphs.map((paragraph, p) => (
            <p key={p}>
              {paragraph.text}
              {paragraph.facts.length > 0 && <span className="refs"> [{paragraph.facts.join(", ")}]</span>}
            </p>
          ))}
          <details>
            <summary>Evidence ({chapter.facts.length})</summary>
            <ul className="evidence">
              {chapter.facts.map((fact) => (
                <Evidence key={fact.id} fact={fact} source={byRef.get(fact.source)} />
              ))}
            </ul>
          </details>
          {chapter.notes && (
            <details>
              <summary>Production notes</summary>
              <p className="notes">{chapter.notes}</p>
            </details>
          )}
        </section>
      ))}
    </article>
  );
}

function Evidence({ fact, source }: { fact: Fact; source?: SourceInfo }) {
  return (
    <li>
      <div>
        <strong>{fact.id}</strong> <span className={`tag tag-${fact.kind === "fact" ? "ok" : "wait"}`}>{fact.kind}</span>{" "}
        {fact.statement}
      </div>
      <blockquote>“{fact.quote}”</blockquote>
      {source && (
        <a href={source.url} target="_blank" rel="noreferrer">
          {source.publisher}: {source.title}
        </a>
      )}
    </li>
  );
}

function Sources({ sources, run }: { sources: SourceInfo[]; run: ScriptRunInfo | null }) {
  return (
    <details className="panel sources">
      <summary>
        Sources ({sources.length})
        {run && run.discardedFacts > 0 && `, ${run.discardedFacts} facts discarded because their quote was not found`}
      </summary>
      {run?.searchErrors.map((message) => (
        <p key={message} className="pending">
          {message}
        </p>
      ))}
      <ul>
        {sources.map((s) => (
          <li key={s.ref}>
            <strong>{s.ref}</strong>{" "}
            <a href={s.url} target="_blank" rel="noreferrer">
              {s.title}
            </a>
            <small className="muted">
              {s.publisher}, {s.category}
              {s.publishedAt && `, published ${s.publishedAt}`}, retrieved {date(s.retrievedAt)}
            </small>
          </li>
        ))}
      </ul>
    </details>
  );
}
