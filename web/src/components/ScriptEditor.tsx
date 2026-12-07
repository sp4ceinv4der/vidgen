import { t } from "../lib/i18n.ts";
import { useState } from "react";
import type { ScriptVersionInfo } from "../../../src/server/contract.ts";
import { send } from "../lib/send.ts";

/** Edits titles and narration; saving adds a version. Paragraphs are separated by empty lines. */
export function ScriptEditor(props: { id: string; version: ScriptVersionInfo; done: (saved: boolean) => void }) {
  const { id, version, done } = props;
  const [title, setTitle] = useState(version.title);
  const [chapters, setChapters] = useState(() =>
    version.chapters.map((c, from) => ({ from, title: c.title, text: c.paragraphs.map((p) => p.text).join("\n\n") })),
  );
  const [failure, setFailure] = useState<string>();
  const [busy, setBusy] = useState(false);
  const change = (i: number, values: object) => setChapters((all) => all.map((c, n) => (n === i ? { ...c, ...values } : c)));

  async function save() {
    setBusy(true);
    setFailure(undefined);
    try {
      await send("PUT", `/projects/${id}/script`, {
        version: version.version,
        title,
        chapters: chapters.map((chapter) => {
          const before = version.chapters[chapter.from]!.paragraphs;
          const texts = chapter.text.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
          return {
            from: chapter.from,
            title: chapter.title,
            // A paragraph keeps its facts: by its wording if unchanged, otherwise by its place.
            paragraphs: texts.map((text, i) => ({
              text,
              facts: (before.find((p) => p.text === text) ?? before[Math.min(i, before.length - 1)])?.facts ?? [],
            })),
          };
        }),
      });
      done(true);
    } catch (problem) {
      setFailure((problem as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="panel form editor">
      <label>
        {t("Title")}
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      {chapters.map((chapter, i) => (
        <fieldset key={chapter.from}>
          <label>
            {t("Chapter {n}", { n: i + 1 })}
            <input value={chapter.title} onChange={(e) => change(i, { title: e.target.value })} />
          </label>
          <textarea
            aria-label={t("Narration of chapter {n}", { n: i + 1 })}
            rows={Math.min(24, Math.max(6, Math.ceil(chapter.text.length / 80)))}
            value={chapter.text}
            onChange={(e) => change(i, { text: e.target.value })}
          />
          {chapters.length > 1 && (
            <div className="actions">
              <button type="button" onClick={() => setChapters((all) => all.filter((_, n) => n !== i))}>
                {t("Remove this chapter")}
              </button>
            </div>
          )}
        </fieldset>
      ))}
      {failure && (
        <p className="banner" role="alert">
          {failure}
        </p>
      )}
      <div className="actions sticky">
        <button className="primary" disabled={busy} onClick={() => void save()}>
          {t("Save as a new version")}
        </button>
        <button disabled={busy} onClick={() => done(false)}>
          {t("Discard changes")}
        </button>
      </div>
    </section>
  );
}
