import { useState } from "react";
import type { ProductionInfo, ThumbnailInfo } from "../../../src/server/contract.ts";
import { t } from "../lib/i18n.ts";
import { send } from "../lib/send.ts";
import { useAction } from "../lib/useAction.ts";

const LAYOUTS = { words: t("Big words"), number: t("Huge number"), pointer: t("Circle and arrow") };

export function Thumbnails({ production: p, reload }: { production: ProductionInfo; reload: () => void }) {
  const { busy, failure, run } = useAction(reload);
  const [slot, setSlot] = useState(1);
  const current = p.thumbnails.find((x) => x.slot === slot);

  return (
    <details>
      <summary>{t("Thumbnails")}</summary>
      {p.pictures.length === 0 ? (
        <p className="muted">{t("This video shows no pictures or footage to make a thumbnail from.")}</p>
      ) : (
        <div className="actions">
          <button
            className={p.thumbnails.length ? "" : "primary"}
            disabled={busy}
            onClick={() => {
              if (p.thumbnails.length && !window.confirm(t("Replace the three thumbnails with new suggestions?"))) return;
              void run(() => send("POST", `/projects/${p.projectId}/thumbnails`));
            }}
          >
            {busy ? t("Drawing…") : t("Suggest three thumbnails")}
          </button>
          <span className="muted">{t("Free. Write the publishing kit first for better wording.")}</span>
        </div>
      )}
      {failure && (
        <p className="banner" role="alert">
          {failure}
        </p>
      )}
      <ul className="thumbnails">
        {p.thumbnails.map((x) => (
          <li key={x.slot}>
            <button type="button" className={x.slot === slot ? "chosen" : ""} aria-pressed={x.slot === slot} onClick={() => setSlot(x.slot)}>
              <img src={x.url} alt={t("Thumbnail {n}", { n: x.slot })} />
            </button>
          </li>
        ))}
      </ul>
      {p.pictures.length > 0 && (
        // A new form per slot and per drawing, so it starts from what was drawn.
        <Editor key={`${slot}:${current?.url}`} production={p} slot={slot} current={current} busy={busy} run={run} />
      )}
    </details>
  );
}

export function Editor(props: {
  production: ProductionInfo;
  slot: number;
  current: ThumbnailInfo | undefined;
  busy: boolean;
  run: (change: () => Promise<unknown>) => Promise<void>;
  /** Wording to start from when nothing has been drawn yet. */
  start?: { words: string; number: string };
}) {
  const { production: p, slot, current, busy, run, start } = props;
  const drawn = current?.settings;
  const [source, setSource] = useState(drawn?.source ?? (p.pictures.find((x) => x.title.startsWith("Thumbnail art: ")) ?? p.pictures[0]!).source);
  const [words, setWords] = useState(drawn?.words ?? start?.words ?? "");
  const [layout, setLayout] = useState(drawn?.layout ?? (start?.number ? "number" : "words"));
  const [number, setNumber] = useState(drawn?.number ?? start?.number ?? "");
  const [focus, setFocus] = useState(drawn?.focus ?? { x: 0.68, y: 0.38 });

  const draw = (at = focus) =>
    void run(() => send("POST", `/projects/${p.projectId}/thumbnail`, { slot, source, words, layout, number, focus: at }));

  return (
    <>
      <div className="actions">
        <select aria-label={t("Thumbnail picture")} value={source} onChange={(e) => setSource(e.target.value)}>
          {p.pictures.map((x, i) => (
            <option key={x.source} value={x.source}>
              {i + 1}. {x.title.slice(0, 70)}
            </option>
          ))}
        </select>
        <select aria-label={t("Layout")} value={layout} onChange={(e) => setLayout(e.target.value as typeof layout)}>
          {Object.entries(LAYOUTS).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <input aria-label={t("Thumbnail words")} placeholder={t("2 to 5 words")} value={words} maxLength={40} onChange={(e) => setWords(e.target.value)} />
        {layout === "number" && (
          <input aria-label={t("Number")} placeholder="99%" value={number} maxLength={8} onChange={(e) => setNumber(e.target.value)} />
        )}
        <button disabled={busy || !words.trim()} onClick={() => draw()}>
          {t("Make thumbnail")}
        </button>
      </div>
      {current && (
        <>
          {layout === "pointer" && <p className="muted">{t("Click the large picture to move the circle.")}</p>}
          <img
            className="thumbnail"
            src={current.url}
            alt={t("Thumbnail {n}", { n: slot })}
            onClick={(event) => {
              if (layout !== "pointer" || busy || !words.trim()) return;
              const box = event.currentTarget.getBoundingClientRect();
              const at = { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
              setFocus(at);
              draw(at);
            }}
          />
          <p className="muted">{t("On a phone it looks about this big:")}</p>
          <img className="thumbnail-small" src={current.url} alt="" />
          <p>
            <a href={current.url} download={`thumbnail-${slot}.jpg`}>
              {t("Download thumbnail")}
            </a>
          </p>
        </>
      )}
    </>
  );
}
