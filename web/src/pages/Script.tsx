import { locale, serverText, t } from "../lib/i18n.ts";
import { useState } from "react";
import type {
  Fact,
  FactCheckInfo,
  FactIssue,
  ScriptPage,
  ScriptRunInfo,
  ScriptVersionInfo,
  SourceInfo,
} from "../../../src/server/contract.ts";
import { ProjectTabs } from "../components/ProjectTabs.tsx";
import { ScriptEditor } from "../components/ScriptEditor.tsx";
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
  const [editing, setEditing] = useState(false);

  if (!data) return <p className={error ? "banner" : "muted"}>{error ?? t("Loading the script…")}</p>;
  const { project, run, version, versions, sources, usage, check, retelling } = data;
  const latest = version?.version === versions[0]?.version;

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

  async function request(method: "POST", path: string, body: object) {
    setBusy(true);
    setFailure(undefined);
    try {
      await send(method, `/projects/${id}/script/${path}`, body);
    } catch (problem) {
      setFailure((problem as Error).message);
    }
    await reload();
    setBusy(false);
  }

  function approve() {
    const issues = check?.chapters.flatMap((c) => c ?? []).length ?? 0;
    const unchecked = check?.chapters.filter((c) => c === null).length ?? 0;
    const warning =
      issues || unchecked
        ? t("{unchecked} chapters are not fact-checked and {issues} claims are in question. Approve anyway?", { unchecked: unchecked, issues: issues })
        : t("Approve this version for production?");
    if (window.confirm(warning)) void request("POST", "approve", { version: version!.version, acknowledged: true });
  }

  return (
    <>
      <PageHeader title={project.title} description={project.topic} />
      <ProjectTabs id={id} current="script" />
      {failure && (
        <p className="banner" role="alert">
          {failure}
        </p>
      )}
      {run && run.status !== "done" && <Progress run={run} busy={busy} act={act} />}
      {!run && !version && <p className="muted">{t("No script has been requested for this documentary.")}</p>}

      {version && editing && (
        <ScriptEditor
          id={id}
          version={version}
          done={(saved) => {
            setEditing(false);
            if (saved) {
              setChosen(undefined);
              void reload();
            }
          }}
        />
      )}

      {version && !editing && (
        <>
          <section className="panel script-bar">
            <label>
              {t("Version")}{" "}
              <select value={version.version} onChange={(e) => setChosen(Number(e.target.value))}>
                {versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    {v.version} ({date(v.createdAt)})
                  </option>
                ))}
              </select>
            </label>
            <span>
              {t("{words} words, about {length}", { words: version.wordCount, length: duration(version.minutes * 60) })}
            </span>
            <span className="muted">{version.model}</span>
            {run && run.status !== "writing" && (
              <button
                disabled={busy}
                onClick={() => {
                  if (window.confirm(t("Write another version with the same request? It makes new model calls."))) {
                    void act("generate");
                  }
                }}
              >
                {t("Write a new version")}
              </button>
            )}
            {latest && run?.status !== "writing" && (
              <button
                disabled={busy || check?.running || retelling?.running}
                onClick={() => {
                  const wishes = window.prompt(
                    t("Tell the same facts again with another structure, as a new draft. Produce the current version first if you want its video: only the latest script can be produced. It takes a few minutes. Anything you want done differently? (optional)"),
                    "",
                  );
                  if (wishes !== null) {
                    setChosen(undefined);
                    void request("POST", "retell", { wishes });
                  }
                }}
              >
                {t("Tell it a different way")}
              </button>
            )}
          </section>
          {retelling?.running && (
            <p className="pending">
              {retelling.total
                ? t("Telling it a different way: {done} of {total} chapters written.", { done: retelling.done, total: retelling.total })
                : t("Telling it a different way: planning the new structure.")}
            </p>
          )}
          {retelling?.error && (
            <p className="banner" role="alert">
              {retelling.error}
            </p>
          )}
          {check && <Review version={version} check={check} latest={latest} busy={busy} request={request} approve={approve} edit={() => setEditing(true)} id={id} />}
          <Chapters version={version} sources={sources} issues={check?.chapters ?? []} />
        </>
      )}

      {sources.length > 0 && <Sources sources={sources} run={run} />}
      {usage.calls > 0 && (
        <p className="muted">
          {t("{calls} model calls, {in} tokens in and {out} out. Charged: {cost}", { calls: usage.calls, in: usage.inputTokens.toLocaleString(locale), out: usage.outputTokens.toLocaleString(locale), cost: money(usage.costMicros) })}
          {usage.heldMicros > 0 && `. ${t("Held for calls that may have been charged: {cost}", { cost: money(usage.heldMicros) })}`}.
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
        <h2>{serverText(run.stage)}…</h2>
        <progress value={done} max={3 + run.chaptersTotal} />
        <p className="muted">
          {run.sourceCount > 0 && `${t("{n} sources found.", { n: run.sourceCount })} `}
          {t("This takes several minutes. You can leave this page; keep the studio running.")}
        </p>
        {run.error && <p className="pending">{t("Trying again after: {error}", { error: run.error })}</p>}
        <div className="actions">
          <button disabled={busy} onClick={() => act("cancel")}>
            {t("Cancel")}
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="panel progress">
      <h2>{run.status === "failed" ? t("Writing stopped") : t("Writing cancelled")}</h2>
      {run.error && (
        <p className="banner" role="alert">
          {run.error}
        </p>
      )}
      <p className="muted">{t("Trying again continues after the last finished step.")}</p>
      <div className="actions">
        <button className="primary" disabled={busy} onClick={() => act("retry")}>
          {t("Try again")}
        </button>
        <a href="#/settings">{t("Settings")}</a>
      </div>
    </section>
  );
}

function Review(props: {
  id: string;
  version: ScriptVersionInfo;
  check: FactCheckInfo;
  latest: boolean;
  busy: boolean;
  request: (method: "POST", path: string, body: object) => void;
  approve: () => void;
  edit: () => void;
}) {
  const { id, version, check, latest, busy, request, approve, edit } = props;
  const unchecked = check.chapters.filter((c) => c === null).length;
  const issues = check.chapters.flatMap((c) => c ?? []).length;
  const approved = version.status === "approved";
  const state = check.running
    ? t("Checking facts: {done} of {total} chapters done.", { done: check.chapters.length - unchecked, total: check.chapters.length })
    : unchecked
      ? t("{n} of {total} chapters are not fact-checked.", { n: unchecked, total: check.chapters.length })
      : issues
        ? t("Fact-checked: {n} claims need your attention, marked below.", { n: issues })
        : t("Fact-checked: every claim was found to be supported by its sources.");
  return (
    <section className="panel progress">
      <h2>{approved ? t("Approved") : t("Draft, waiting for your approval")}</h2>
      <p className="muted">{state} {t("A model does the checking, so read the sources for anything that matters.")}</p>
      {check.error && (
        <p className="banner" role="alert">
          {check.error}
        </p>
      )}
      {!latest && <p className="pending">{t("An older version. Choose the latest one to edit or approve.")}</p>}
      {latest && (
        <div className="actions">
          <button disabled={busy || check.running} onClick={edit}>
            {t("Edit")}
          </button>
          <a href={`/api/v1/projects/${id}/script.txt?version=${version.version}`} download>
            {t("Download .txt")}
          </a>
          {unchecked > 0 && (
            <button disabled={busy || check.running} onClick={() => request("POST", "factcheck", { version: version.version })}>
              {t("Check facts")}{check.costMicros ? ` (${t("at most {cost}", { cost: money(check.costMicros) })})` : ""}
            </button>
          )}
          <label className="button">
            {t("Upload .txt")}
            <input
              type="file"
              accept=".txt,text/plain"
              hidden
              disabled={busy || check.running}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) request("POST", "upload", { version: version.version, text: await file.text() });
              }}
            />
          </label>
          {!approved && (
            <button className="primary" disabled={busy || check.running} onClick={approve}>
              {t("Approve this script")}
            </button>
          )}
          {approved && <a href={`#/project/${id}/scenes`}>{t("Continue to scenes")}</a>}
        </div>
      )}
    </section>
  );
}

const VERDICTS: Record<FactIssue["verdict"], string> = {
  unsupported: t("Not in the sources"),
  overstated: t("Overstated"),
  contradicted: t("Contradicted"),
  weak_source: t("Weak source"),
};

function Chapters({ version, sources, issues }: { version: ScriptVersionInfo; sources: SourceInfo[]; issues: (FactIssue[] | null)[] }) {
  const byRef = new Map(sources.map((s) => [s.ref, s]));
  return (
    <article className="panel script">
      <p className="summary">{version.summary}</p>
      <nav aria-label={t("Chapters")}>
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
          <small className="muted">{t("{n} words", { n: chapter.wordCount })}</small>
          {chapter.paragraphs.map((paragraph, p) => (
            <p key={p}>
              {paragraph.text}
              {paragraph.facts.length > 0 && <span className="refs"> [{paragraph.facts.join(", ")}]</span>}
            </p>
          ))}
          {issues[i]?.map((issue, n) => (
            <div key={n} className="pending">
              <strong>{VERDICTS[issue.verdict]}:</strong> “{issue.sentence}”<br />
              {issue.explanation}
              {issue.suggestion && (
                <>
                  <br />
                  {t("Suggested: {text}", { text: issue.suggestion })}
                </>
              )}
            </div>
          ))}
          <details>
            <summary>{t("Evidence ({n})", { n: chapter.facts.length })}</summary>
            <ul className="evidence">
              {chapter.facts.map((fact) => (
                <Evidence key={fact.id} fact={fact} source={byRef.get(fact.source)} />
              ))}
            </ul>
          </details>
          {chapter.notes && (
            <details>
              <summary>{t("Production notes")}</summary>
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
        <strong>{fact.id}</strong> <span className={`tag tag-${fact.kind === "fact" ? "ok" : "wait"}`}>{t(fact.kind)}</span>{" "}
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
        {t("Sources ({n})", { n: sources.length })}
        {run && run.discardedFacts > 0 && `, ${t("{n} facts discarded because their quote was not found", { n: run.discardedFacts })}`}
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
              {s.publishedAt && `, ${t("published {date}", { date: s.publishedAt })}`}, {t("retrieved {date}", { date: date(s.retrievedAt) })}
            </small>
          </li>
        ))}
      </ul>
    </details>
  );
}
