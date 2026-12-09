import { t } from "../lib/i18n.ts";
import { useState } from "react";
import type { ClipEstimate, OwnClip, SceneInfo } from "../../../src/server/contract.ts";
import { money } from "../lib/format.ts";
import { send } from "../lib/send.ts";
import { useAction } from "../lib/useAction.ts";
import { useResource } from "../lib/useResource.ts";

const SOURCES = { animation: t("Animation"), stock: t("Library footage"), ai: t("AI-generated") };

export function SceneCard(props: {
  id: string;
  number: number;
  scene: SceneInfo;
  providers: string[];
  reload: () => void;
  locked: boolean;
}) {
  const { id, number, scene, providers, reload, locked } = props;
  const { busy, failure, run } = useAction(reload);
  const [typed, setQuery] = useState<string>();
  const query = typed ?? scene.query;
  const [kind, setKind] = useState<"video" | "image">("video");
  const [json, setJson] = useState<string>();
  const [prompt, setPrompt] = useState<string>();
  const [provider, setProvider] = useState(providers[0] ?? "");
  const [writing, setWriting] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const path = `/projects/${id}/scenes/${scene.key}`;
  const off = busy || locked;
  const { clip, rendered, media } = scene;
  const unsent = clip?.status === "suggested" || clip?.status === "failed";
  const canReplace = !clip || unsent || clip.status === "approved";
  const canSend = unsent && (clip.replacement || scene.source === "animation");

  async function replace() {
    setWriting(true);
    await run(async () => {
      await send("POST", `${path}/replace`);
      setPrompt(undefined);
    });
    setWriting(false);
  }

  const sendClip = () =>
    run(async () => {
      if (prompt !== undefined && prompt !== clip!.prompt) await send("PUT", `${path}/prompt`, { prompt });
      const estimate = await send<ClipEstimate>("POST", `/projects/${id}/clips/estimate`, { provider });
      const one = estimate.clips.find((c) => c.key === scene.key);
      if (!one) throw new Error(t("This clip cannot be sent now."));
      const question = t("Send this clip to {provider} for {cost}? Length: {seconds} s.", {
        provider,
        cost: money(one.micros),
        seconds: one.seconds,
      });
      const again = one.repeat ? `${t("You have already paid for this shot. Use it from your clips, or change the prompt.")}\n\n` : "";
      if (!window.confirm(`${again}${question}\n\n${one.prompt}`)) return;
      await send("POST", `/projects/${id}/clips/send`, { provider, keys: [scene.key] });
    });

  return (
    <article className="panel scene">
      <header>
        <h3>
          {number}. {scene.title}
        </h3>
        <span className={`tag tag-${scene.source === "animation" ? "idle" : "ok"}`}>
          {SOURCES[scene.source]}
          {scene.source === "animation" && `: ${scene.template}`}
        </span>
        {scene.seconds !== null && <span className="muted">{scene.seconds.toFixed(1)} s</span>}
      </header>
      <div className="scene-body">
        <div className="preview">
          {rendered ? (
            <video src={rendered.url} controls preload="metadata" />
          ) : media?.kind === "video" ? (
            <video src={media.url} controls muted preload="metadata" />
          ) : media ? (
            <img src={media.url} alt="" />
          ) : (
            <p className="muted">{scene.searched ? t("The {name} animation is drawn during production.", { name: scene.template }) : t("Not looked for yet.")}</p>
          )}
          {media && (
            <small className="muted">
              {media.credit}
              {media.pageUrl && (
                <>
                  {" "}
                  <a href={media.pageUrl} target="_blank" rel="noreferrer">
                    {t("Source")}
                  </a>
                </>
              )}
            </small>
          )}
        </div>
        <div className="detail">
          <p className="narration">{scene.sentences.join(" ")}</p>
          {scene.note && <p className="pending">{scene.note}</p>}
          {failure && (
            <p className="banner" role="alert">
              {failure}
            </p>
          )}

          {rendered && (
            <div className="actions">
              <span className="muted">{t("Animation: {status}", { status: t(rendered.review.replace("_", " ")) })}</span>
              {(["approved", "rejected"] as const).map((status) => (
                <button
                  key={status}
                  disabled={off || rendered.review === status}
                  onClick={() => void run(() => send("POST", `/animations/${rendered.animationId}/review`, { status }))}
                >
                  {status === "approved" ? t("Approve") : t("Reject")}
                </button>
              ))}
            </div>
          )}

          {canReplace && (
            <div className="actions">
              <button disabled={off} onClick={() => void replace()}>
                {writing ? t("Writing the prompt…") : t("Replace with AI video")}
              </button>
            </div>
          )}

          {clip && (
            <fieldset>
              <legend>
                {t("Generated clip: {status}", { status: t(clip.status.replace("_", " ")) })}
                {clip.costMicros !== null && `, ${money(clip.costMicros)}`}
              </legend>
              {clip.error && <p className="banner">{clip.error}</p>}
              {clip.status === "needs_review" && (
                <p className="pending">{t("It may have been charged and was not resent. Check the provider's console.")}</p>
              )}
              {clip.status === "stalled" && (
                <div className="actions">
                  <button disabled={off} onClick={() => void run(() => send("POST", `${path}/ask`))}>
                    {t("Ask the provider again")}
                  </button>
                </div>
              )}
              {clip.url && <video src={clip.url} controls preload="metadata" />}
              {unsent && (
                <>
                  <textarea aria-label={t("Prompt")} rows={3} value={prompt ?? clip.prompt} onChange={(e) => setPrompt(e.target.value)} />
                  {prompt !== undefined && prompt !== clip.prompt && (
                    <div className="actions">
                      <button disabled={off} onClick={() => void run(() => send("PUT", `${path}/prompt`, { prompt }))}>
                        {t("Save prompt")}
                      </button>
                    </div>
                  )}
                  <div className="actions">
                    {canSend && (
                      <>
                        <select aria-label={t("Video provider")} value={provider} onChange={(e) => setProvider(e.target.value)}>
                          {providers.map((p) => (
                            <option key={p}>{p}</option>
                          ))}
                        </select>
                        <button className="primary" disabled={off || !provider} onClick={() => void sendClip()}>
                          {t("See cost and send…")}
                        </button>
                      </>
                    )}
                    {clip.replacement && (
                      <button disabled={off} onClick={() => void run(() => send("PUT", `${path}/prompt`, { prompt: "" }))}>
                        {t("Keep the current picture")}
                      </button>
                    )}
                  </div>
                </>
              )}
              {(clip.status === "ready" || clip.status === "approved") && (
                <div className="actions">
                  {clip.status === "ready" && (
                    <button className="primary" disabled={off} onClick={() => void run(() => send("POST", `${path}/clip`, { verdict: "approved" }))}>
                      {t("Use this clip")}
                    </button>
                  )}
                  <button disabled={off} onClick={() => void run(() => send("POST", `${path}/clip`, { verdict: "rejected" }))}>
                    {t("Reject")}
                  </button>
                </div>
              )}
            </fieldset>
          )}

          <details onToggle={(e) => setBrowsing(e.currentTarget.open)}>
            <summary>{t("Use an AI clip you already have")}</summary>
            {browsing && (
              <OwnClips
                id={id}
                number={number}
                seconds={scene.seconds}
                disabled={off}
                use={(generationId) => void run(() => send("POST", `${path}/reuse`, { generationId }))}
              />
            )}
          </details>

          <details>
            <summary>{t("Change the picture")}</summary>
            <form
              className="actions"
              onSubmit={(event) => {
                event.preventDefault();
                void run(() => send("POST", `${path}/search`, { query, kind }));
              }}
            >
              <input aria-label={t("Search libraries")} placeholder={t("Search the libraries")} value={query} onChange={(e) => setQuery(e.target.value)} />
              <select aria-label={t("Kind")} value={kind} onChange={(e) => setKind(e.target.value as "video" | "image")}>
                <option value="video">{t("Footage")}</option>
                <option value="image">{t("Photographs")}</option>
              </select>
              <button type="submit" disabled={off || query.trim().length < 2}>
                {t("Search")}
              </button>
              <button type="button" disabled={off} onClick={() => void run(() => send("PUT", `${path}/visual`, {}))}>
                {t("Use a text card")}
              </button>
            </form>
            {scene.candidates.length > 0 && (
              <ul className="candidates">
                {scene.candidates.map((c) => (
                  <li key={c.pageUrl}>
                    <img src={c.previewUrl} alt={c.title} loading="lazy" />
                    <small>
                      {c.library}
                      {c.durationSeconds !== null && `, ${Math.round(c.durationSeconds)} s`}
                      {c.score !== null && `, ${t("score {n}/10", { n: c.score })}`}
                    </small>
                    <a href={c.pageUrl} target="_blank" rel="noreferrer">
                      {t("View")}
                    </a>
                    <button disabled={off} onClick={() => void run(() => send("POST", `${path}/choose`, { index: c.index }))}>
                      {t("Use")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <details>
              <summary>{t("Animation parameters (advanced)")}</summary>
              <textarea
                aria-label={t("Animation parameters")}
                rows={8}
                spellCheck={false}
                value={json ?? JSON.stringify(scene.visual, null, 2)}
                onChange={(e) => setJson(e.target.value)}
              />
              <div className="actions">
                <button
                  disabled={off || json === undefined}
                  onClick={() => void run(async () => send("PUT", `${path}/visual`, { visual: JSON.parse(json!) }))}
                >
                  {t("Use these parameters")}
                </button>
              </div>
            </details>
          </details>
        </div>
      </div>
    </article>
  );
}

/** Loaded only when opened: there is one of these on every scene. */
function OwnClips(props: { id: string; number: number; seconds: number | null; disabled: boolean; use: (generationId: string) => void }) {
  const { id, number, seconds, disabled, use } = props;
  const { data, error } = useResource<OwnClip[]>(`/projects/${id}/clips`);
  if (!data) return <p className={error ? "banner" : "muted"}>{error ?? t("Loading the clips…")}</p>;
  if (!data.length) return <p className="muted">{t("No finished AI clips yet.")}</p>;
  // Those not on screen anywhere come first.
  const clips = [...data].sort((a, b) => Number(a.scene !== null) - Number(b.scene !== null));
  return (
    <ul className="candidates">
      {clips.map((c) => {
        // The same allowance as the server: slowed to 0.8x and the last frame held for 2 s.
        const short = seconds !== null && c.seconds * 1.25 + 2 < seconds;
        return (
          <li key={c.generationId}>
            <video src={c.url} controls muted preload="metadata" title={c.prompt} />
            <small>
              {c.documentary}, {c.seconds} s{!c.accepted && `, ${c.rejected ? t("rejected") : t("not accepted yet")}`}
              {c.scene !== null && `, ${t("in scene {n}", { n: c.scene })}`}
              {short && `, ${t("too short for this scene")}`}
            </small>
            <button disabled={disabled || short || c.scene === number} onClick={() => use(c.generationId)}>
              {t("Use")}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
