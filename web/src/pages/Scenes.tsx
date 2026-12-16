import { serverText, t } from "../lib/i18n.ts";
import { useEffect, useState } from "react";
import type { ClipEstimate, SceneInfo, ScenesPage } from "../../../src/server/contract.ts";
import { costText } from "../components/CostSummary.tsx";
import { PageHeader } from "../components/PageHeader.tsx";
import { ProjectTabs } from "../components/ProjectTabs.tsx";
import { SceneCard } from "../components/SceneCard.tsx";
import { VoiceSample } from "../components/VoiceSample.tsx";
import { money } from "../lib/format.ts";
import { send } from "../lib/send.ts";
import { useAction } from "../lib/useAction.ts";
import { useResource } from "../lib/useResource.ts";
import { DELIVERIES, isPaid, VOICES, type Delivery } from "../lib/voices.ts";

const SIZES = [
  { label: t("1440p, 30 fps (sharp)"), width: 2560, height: 1440, fps: 30 },
  { label: t("1080p, 30 fps (final)"), width: 1920, height: 1080, fps: 30 },
  { label: t("4K, 30 fps (very slow)"), width: 3840, height: 2160, fps: 30 },
  { label: t("360p, 15 fps (quick preview)"), width: 640, height: 360, fps: 15 },
];

export function Scenes({ id }: { id: string }) {
  const { data, error, reload } = useResource<ScenesPage>(`/projects/${id}/scenes`);
  const { busy, failure, run } = useAction(reload);
  const [size, setSize] = useState(0);
  const [music, setMusic] = useState("");
  const [starting, setStarting] = useState(false);
  const [preparing, setPreparing] = useState<{ done: number; total: number } | null>(null);
  useEffect(() => {
    if (!starting) return setPreparing(null);
    const timer = setInterval(() => {
      void fetch(`/api/v1/projects/${id}/produce-progress`).then((r) => r.json()).then(setPreparing, () => undefined);
    }, 1500);
    return () => clearInterval(timer);
  }, [starting, id]);
  const [voice, setVoice] = useState("");
  const [style, setStyle] = useState<Delivery>();

  if (!data) return <p className={error ? "banner" : "muted"}>{error ?? t("Loading the scenes…")}</p>;
  const { project, blocked, plan, libraries } = data;
  const act = (path: string, body?: object) => run(() => send("POST", `/projects/${id}/${path}`, body ?? {}));
  const missing = libraries.filter((l) => !l.ready).map((l) => l.name);
  const working = plan?.status === "working";
  const narrator = voice || data.voice.id;
  const delivery = style ?? data.voice.delivery ?? "documentary";

  function startPlan() {
    const cost = data!.planCostMicros ? ` ${t("Model calls cost at most about {cost}.", { cost: money(data!.planCostMicros) })}` : "";
    const replace = plan ? ` ${t("The current scenes are replaced. Footage and approved AI clips you already have are used again where they fit the narration.")}` : "";
    const speech = isPaid(narrator) ? ` ${t("Grok narration is charged too, per character.")}` : "";
    if (window.confirm(`${t("Plan the scenes and search for footage?")}${cost}${speech}${replace}`)) {
      void act("scenes/plan", { voice: narrator, delivery });
    }
  }

  async function produce() {
    const { label, ...output } = SIZES[size]!;
    if (!window.confirm(`${t("Produce the video?")}\n\n${costText(data!.cost)}`)) return;
    setStarting(true);
    await run(async () => {
      await send("POST", `/projects/${id}/produce`, { ...output, ...(music && { music }) });
      window.location.hash = "#/production";
    });
    setStarting(false);
  }

  return (
    <>
      <PageHeader title={project.title} description={project.topic} />
      <ProjectTabs id={id} current="scenes" />
      {failure && (
        <p className="banner" role="alert">
          {failure}
        </p>
      )}
      {missing.length > 0 && (
        <p className="pending">
          {t("{names} not searched: no key. Add free keys for far more footage in", { names: missing.join(", ") })} <a href="#/settings">{t("Settings")}</a>.
        </p>
      )}

      <section className="panel progress" aria-live="polite">
        <h2>
          {working
            ? `${serverText(plan.stage)}…`
            : plan
              ? plan.status === "done"
                ? t("{n} scenes", { n: plan.scenes.length })
                : plan.status === "failed"
                  ? t("Planning stopped")
                  : t("Planning cancelled")
              : t("No scenes yet")}
        </h2>
        {blocked && <p className="muted">{serverText(blocked)}</p>}
        {plan && <p className="muted">{costText(data.cost)}</p>}
        {working && <p className="pending">{t("Scene buttons are locked while planning runs. Cancel to change scenes now; Try again then carries on where it stopped.")}</p>}
        {plan?.stale && <p className="pending">{t("The script changed after these scenes were planned. Plan them again.")}</p>}
        {plan?.error && plan.status !== "done" && (
          <p className={plan.status === "failed" ? "banner" : "pending"}>{plan.error}</p>
        )}
        <div className="actions">
          {!working && !blocked && (
            <select aria-label={t("Narrator voice")} value={narrator} onChange={(e) => setVoice(e.target.value)}>
              {VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          )}
          {!working && !blocked && isPaid(narrator) && (
            <select aria-label={t("Delivery")} value={delivery} onChange={(e) => setStyle(e.target.value as Delivery)}>
              {DELIVERIES.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          )}
          {!working && !blocked && <VoiceSample voice={narrator} delivery={delivery} />}
          {!working && !blocked && (
            <button className={plan ? "" : "primary"} disabled={busy} onClick={startPlan}>
              {plan ? t("Plan again") : t("Plan scenes")}
            </button>
          )}
          {plan && !working && !plan.stale && !blocked && (
            <button
              disabled={busy}
              onClick={() => {
                if (window.confirm(t("Rewrite the words on the text cards so they tell the story with the sound off? Footage, clips, maps and charts stay as they are. This is one call to the writing model."))) {
                  void act("scenes/cards");
                }
              }}
            >
              {t("Rewrite on-screen text")}
            </button>
          )}
          {plan?.status === "done" && !plan.stale && !blocked && (
            <button
              disabled={busy}
              onClick={() => {
                if (window.confirm(t("Draw animations (labels, figures, marks, logos) over the footage scenes where they add something? Scenes that already have one keep it. Free: the writing model picks the scenes and the animations are drawn on this computer."))) {
                  void act("scenes/overlays");
                }
              }}
            >
              {t("Animate over footage")}
            </button>
          )}
          {working && (
            <button disabled={busy} onClick={() => void act("scenes/cancel")}>
              {t("Cancel")}
            </button>
          )}
          {(plan?.status === "failed" || plan?.status === "cancelled") && (
            <button className="primary" disabled={busy} onClick={() => void act("scenes/retry")}>
              {t("Try again")}
            </button>
          )}
          {plan?.status === "done" && !plan.stale && !blocked && (
            <>
              <select aria-label={t("Video size")} value={size} onChange={(e) => setSize(Number(e.target.value))}>
                {SIZES.map((s, i) => (
                  <option key={s.label} value={i}>
                    {s.label}
                  </option>
                ))}
              </select>
              <select aria-label={t("Background music")} value={music} onChange={(e) => setMusic(e.target.value)}>
                <option value="">{t("No music")}</option>
                {data.music.map((track) => (
                  <option key={track.source} value={track.source}>
                    {track.title}
                  </option>
                ))}
              </select>
              <button className="primary" disabled={busy} onClick={() => void produce()}>
                {starting ? t("Preparing the pictures…") : t("Produce video")}
              </button>
              {starting && (
                <p className="pending" role="status">
                  {t("Cutting subjects out of pictures on this computer before the video is queued. This can take a few minutes; the page moves on by itself.")}
                  {preparing && preparing.total > 0 && ` ${t("{done} of {total}", { done: preparing.done, total: preparing.total })}`}
                </p>
              )}
              {starting && preparing && preparing.total > 0 && (
                <progress value={preparing.done} max={preparing.total} aria-label={t("Preparing the pictures…")} />
              )}
            </>
          )}
        </div>
      </section>

      {plan?.status === "done" && <Suggestions id={id} scenes={plan.scenes} providers={data.videoProviders} reload={reload} />}
      {plan && <Chapters id={id} scenes={plan.scenes} providers={data.videoProviders} reload={reload} locked={working} />}
    </>
  );
}

function Chapters(props: { id: string; scenes: SceneInfo[]; providers: string[]; reload: () => void; locked: boolean }) {
  const { id, scenes, providers, reload, locked } = props;
  return (
    <>
      {scenes.map((scene, i) => (
        <div key={scene.key}>
          {scene.chapter !== scenes[i - 1]?.chapter && <h2 className="chapter">{scene.chapter}</h2>}
          <SceneCard id={id} number={i + 1} scene={scene} providers={providers} reload={reload} locked={locked} />
        </div>
      ))}
    </>
  );
}

/** Generated clips are paid: the owner picks the provider, sees the cost and confirms. */
function Suggestions(props: { id: string; scenes: SceneInfo[]; providers: string[]; reload: () => void }) {
  const { id, scenes, providers, reload } = props;
  const { busy, failure, run } = useAction(reload);
  const [provider, setProvider] = useState(providers[0] ?? "");
  const waiting = scenes.filter(
    (s) => s.clip && (s.source === "animation" || s.clip.replacement) && ["suggested", "failed"].includes(s.clip.status),
  );
  const review = scenes.filter((s) => s.clip?.status === "ready").length;
  const sending = scenes.filter((s) => s.clip?.status === "sending").length;
  if (!waiting.length && !review && !sending) return null;

  const sendAll = () =>
    run(async () => {
      const estimate = await send<ClipEstimate>("POST", `/projects/${id}/clips/estimate`, { provider });
      const list = estimate.clips.map((c) => `• ${c.title} (${c.seconds}s, ${money(c.micros)})${c.repeat ? `, ${t("repeats an earlier shot")}` : ""}`).join("\n");
      if (!window.confirm(`${t("Send {n} clips to {provider} for {cost}?", { n: estimate.clips.length, provider: provider, cost: money(estimate.totalMicros) })}\n\n${list}`)) return;
      await send("POST", `/projects/${id}/clips/send`, { provider, keys: estimate.clips.map((c) => c.key) });
    });

  return (
    <section className="panel progress">
      <h2>{t("Generated clips")}</h2>
      <p className="muted">
        {waiting.length > 0 && `${t("{n} scenes have a generated clip waiting to be sent.", { n: waiting.length })} `}
        {sending > 0 && `${t("{n} being generated.", { n: sending })} `}
        {review > 0 && `${t("{n} waiting for your review below.", { n: review })} `}
        {t("Nothing is sent or used without your approval.")}
      </p>
      {failure && (
        <p className="banner" role="alert">
          {failure}
        </p>
      )}
      {waiting.length > 0 && (
        <div className="actions">
          <select aria-label={t("Video provider")} value={provider} onChange={(e) => setProvider(e.target.value)}>
            {providers.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <button disabled={busy || !provider} onClick={() => void sendAll()}>
            {t("See cost and send…")}
          </button>
        </div>
      )}
    </section>
  );
}
