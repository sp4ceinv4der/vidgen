import { useState } from "react";
import type { PackagingInfo, ProductionInfo } from "../../../src/server/contract.ts";
import { Editor } from "../components/Thumbnails.tsx";
import { PageHeader } from "../components/PageHeader.tsx";
import { ProjectTabs } from "../components/ProjectTabs.tsx";
import { money } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { send } from "../lib/send.ts";
import { useAction } from "../lib/useAction.ts";
import { useResource } from "../lib/useResource.ts";

function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1_500);
        })
      }
    >
      {copied ? t("Copied") : t("Copy")}
    </button>
  );
}

/** Titles with thumbnails to try against each other in YouTube's Test & Compare. */
export function Packaging({ id }: { id: string }) {
  const production = useResource<ProductionInfo[]>("/production");
  const packaging = useResource<PackagingInfo>(`/projects/${id}/packaging`);
  const reload = () => {
    production.reload();
    packaging.reload();
  };
  const { busy, failure, run } = useAction(reload);
  
  const info = packaging.data;
  const p = production.data?.filter((x) => x.projectId === id).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  if (!info || !production.data) {
    const error = packaging.error ?? production.error;
    return <p className={error ? "banner" : "muted"}>{error ?? t("Loading…")}</p>;
  }

  return (
    <>
      <PageHeader title={p?.title ?? t("Thumbnails and titles")} description={t("Title and thumbnail combinations to try against each other in YouTube's Test & Compare.")} />
      <ProjectTabs id={id} current="packaging" />
      {failure && (
        <p className="banner" role="alert">
          {failure}
        </p>
      )}
      {!info.produced || !p ? (
        <section className="panel empty">
          <h2>{t("Produce the video first")}</h2>
          <p>{t("Combinations are written from the finished video and thumbnails are made from its pictures.")}</p>
        </section>
      ) : (
        <>
          <section className="panel progress">
            <h2>{t("1. Combinations from Claude")}</h2>
            <p className="muted">
              {t("Three different angles, each a title and thumbnail words that add to each other. One model call.")}
            </p>
            <div className="actions">
              <button
                className={info.packages.length ? "" : "primary"}
                disabled={busy}
                onClick={() => {
                  if (info.packages.length && !window.confirm(t("Replace the three combinations with new ones?"))) return;
                  if (window.confirm(t("Ask the script writer's model for three title and thumbnail combinations? It makes one model call."))) {
                    void run(() => send("POST", `/projects/${id}/packages`));
                  }
                }}
              >
                {busy ? t("Working…") : info.packages.length ? t("Write new combinations") : t("Write combinations")}
              </button>
            </div>
          </section>

          {info.art.some((x) => x.slot < 1 || x.slot > info.packages.length) && (
            <section className="panel progress">
              <h2>{t("Generated pictures not tied to a combination")}</h2>
              <p className="muted">{t("Approving adds the picture to the list of pictures for any thumbnail below.")}</p>
              <Candidates id={id} items={info.art.filter((x) => x.slot < 1 || x.slot > info.packages.length)} busy={busy} run={run} />
            </section>
          )}

          {info.packages.map((pack, i) => {
            const slot = i + 1;
            return (
              <Combination
                key={`${slot}:${pack.title}:${pack.subject}`}
                id={id}
                slot={slot}
                pack={pack}
                info={info}
                production={p}
                busy={busy}
                run={run}
                failure={failure}
              />
            );
          })}

          {info.packages.length > 0 && (
            <p className="muted">
              {t("To test: make each thumbnail, download it, and upload the three in YouTube Studio's Test & Compare for this video. Copy the title of the combination you publish with.")}
            </p>
          )}
        </>
      )}
    </>
  );
}

type Art = PackagingInfo["art"][number];

/** Generated pictures waiting for a decision. Each opens large before it is accepted. */
function Candidates(props: {
  id: string;
  items: Art[];
  busy: boolean;
  run: (change: () => Promise<unknown>) => Promise<void>;
}) {
  const { id, items, busy, run } = props;
  const [open, setOpen] = useState<Art>();
  const approve = (x: Art) => {
    setOpen(undefined);
    void run(() => send("POST", `/projects/${id}/thumbnail-art/approve`, { name: x.name }));
  };
  const reject = (x: Art) => {
    setOpen(undefined);
    void run(() => send("POST", `/projects/${id}/thumbnail-art/reject`, { name: x.name }));
  };
  return (
    <>
      <ul className="thumbnails">
        {items.map((x) => (
          <li key={x.name}>
            <button type="button" aria-label={t("Open the picture")} onClick={() => setOpen(x)}>
              <img src={x.url} alt={t("Generated background")} />
            </button>
            <div className="actions">
              <button className="primary" disabled={busy} onClick={() => approve(x)}>
                {t("Approve")}
              </button>
              <button disabled={busy} onClick={() => reject(x)}>
                {t("Reject")}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {open && (
        <dialog
          className="art-dialog"
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onClose={() => setOpen(undefined)}
          onClick={(event) => event.target === event.currentTarget && setOpen(undefined)}
        >
          <img src={open.url} alt={t("Generated background")} />
          <div className="actions">
            <button className="primary" disabled={busy} onClick={() => approve(open)}>
              {t("Approve and use")}
            </button>
            <button disabled={busy} onClick={() => reject(open)}>
              {t("Reject")}
            </button>
            <button onClick={() => setOpen(undefined)}>{t("Close")}</button>
          </div>
        </dialog>
      )}
    </>
  );
}

type Part = "title" | "words" | "subject" | "all";

function Combination(props: {
  id: string;
  slot: number;
  pack: PackagingInfo["packages"][number];
  info: PackagingInfo;
  production: ProductionInfo;
  busy: boolean;
  run: (change: () => Promise<unknown>) => Promise<void>;
  failure: string | undefined;
}) {
  const { id, slot, pack, info, production: p, busy, run, failure } = props;
  const [title, setTitle] = useState(pack.title);
  const [subject, setSubject] = useState(pack.subject);
  const [part, setPart] = useState<Part>("title");
  const [instruction, setInstruction] = useState("");
  const current = p.thumbnails.find((x) => x.slot === slot);
  const cost = info.pictureMicros;
  const waiting = info.art.filter((x) => x.slot === slot);
  const save = (changes: Partial<typeof pack>) => run(() => send("POST", `/projects/${id}/packages/${slot}`, changes));

  function generate() {
    const price = cost === null ? "" : ` ${t("It costs about {cost}.", { cost: money(cost) })}`;
    if (!window.confirm(`${t("Ask Grok for one AI-generated background picture? You look at it before it is used.")}${price}`)) return;
    void run(() => send("POST", `/projects/${id}/thumbnail-art`, { subject, count: 1, slot }));
  }

  function rewrite(request = { instruction, part }) {
    if (!window.confirm(t("Ask the script writer's model to rewrite this? It makes one model call."))) return;
    void run(() => send("POST", `/projects/${id}/packages/${slot}/revise`, request));
  }

  return (
    <section className="panel progress">
      {waiting.length > 0 && (
        <div className="field waiting">
          <span className="label">{t("New picture: look at it, then approve to replace this thumbnail")}</span>
          <Candidates id={id} items={waiting} busy={busy} run={run} />
        </div>
      )}
      <h2>{t("Combination {n}", { n: slot })}</h2>
      {pack.angle && <p className="muted">{pack.angle}</p>}

      <div className="field">
        <label htmlFor={`title-${slot}`}>{t("Title")}</label>
        <div className="actions">
          <input
            id={`title-${slot}`}
            className="wide"
            value={title}
            maxLength={100}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => title.trim() && title !== pack.title && void save({ title })}
          />
          <Copy text={title} />
        </div>
        <span className={title.length > 70 ? "banner" : "muted"}>{t("{n} of 70 characters", { n: title.length })}</span>
      </div>

      <div className="field">
        <label htmlFor={`prompt-${slot}`}>{t("Picture prompt")}</label>
        <textarea
          id={`prompt-${slot}`}
          rows={3}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          onBlur={() => subject.trim().length >= 3 && subject !== pack.subject && void save({ subject })}
        />
        <div className="actions">
          <button
            disabled={busy}
            onClick={() =>
              rewrite({
                part: "subject",
                instruction:
                  "Write a stronger image prompt: more concrete and physical, one decisive detail, a clear camera, light and colour contrast, subject on the right",
              })
            }
          >
            {t("Improve prompt with Claude")}
          </button>
        </div>
      </div>

      <div className="field">
        <label htmlFor={`ask-${slot}`}>{t("Change with Claude")}</label>
        <div className="actions">
          <select aria-label={t("What to change")} value={part} onChange={(e) => setPart(e.target.value as Part)}>
            <option value="title">{t("Title")}</option>
            <option value="subject">{t("Picture prompt")}</option>
            <option value="words">{t("Thumbnail words")}</option>
            <option value="all">{t("Everything")}</option>
          </select>
          <input
            id={`ask-${slot}`}
            className="wide"
            placeholder={t("For example: shorter, more mysterious, about the anchor")}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
          />
          <button disabled={busy || instruction.trim().length < 3} onClick={() => rewrite()}>
            {busy ? t("Working…") : t("Rewrite")}
          </button>
        </div>
        <span className="muted">{t("Tell Claude what to change here. The picture prompt above is what Grok is sent, not an instruction to Claude.")}</span>
        {failure && (
          <p className="banner" role="alert">
            {failure}
          </p>
        )}
      </div>

      <div className="field">
        <span className="label">{t("Background")}</span>
        <div className="actions">
          <button disabled={busy || !info.xaiReady || subject.trim().length < 3} onClick={generate}>
            {t("Generate picture with Grok")}
          </button>
          <span className="muted">
            {!info.xaiReady
              ? t("Add an xAI key in Settings.")
              : cost === null
                ? t("No price is set for it.")
                : t("Paid, about {cost}.", { cost: money(cost) })}
          </span>
        </div>
        <span className="muted">{t("Or use any picture of the video below; the list includes approved backgrounds.")}</span>
      </div>

      <div className="field">
        <span className="label">{t("Thumbnail")}</span>
        <Editor key={`${slot}:${current?.url}:${pack.words}`} production={p} slot={slot} current={current} busy={busy} run={run} start={{ words: pack.words, number: pack.number }} />
      </div>
    </section>
  );
}
