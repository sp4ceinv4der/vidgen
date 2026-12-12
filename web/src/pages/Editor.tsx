import { useEffect, useRef, useState } from "react";
import type { EditorInfo, EditorSceneInfo, ScenesPage } from "../../../src/server/contract.ts";
import { PageHeader } from "../components/PageHeader.tsx";
import { ProjectTabs } from "../components/ProjectTabs.tsx";
import { SceneCard } from "../components/SceneCard.tsx";
import { serverText, t } from "../lib/i18n.ts";
import { send } from "../lib/send.ts";
import { useAction } from "../lib/useAction.ts";
import { useResource } from "../lib/useResource.ts";

const STATES = {
  waiting: t("Waiting for narration"),
  narrated: t("Narrated, not drawn yet"),
  rendering: t("Drawing"),
  ready: t("Ready"),
  outdated: t("In the video; drawn with an older design"),
  failed: t("Failed"),
};
const EDITS = {
  changed: t("Changed, not drawn"),
  queued: t("Waiting to draw"),
  rendering: t("Drawing the change"),
  ready: t("Change ready"),
  failed: t("Change failed"),
};

/** Scene by scene: each appears when it is drawn, can be changed and drawn again alone, and the
    video file is made again only when asked. */
export function Editor({ id }: { id: string }) {
  const editor = useResource<EditorInfo>(`/projects/${id}/editor`);
  const scenes = useResource<ScenesPage>(`/projects/${id}/scenes`);
  const reload = () => {
    editor.reload();
    scenes.reload();
  };
  const { busy, failure, run } = useAction(reload);
  const [chosen, setChosen] = useState<string>();
  const [playing, setPlaying] = useState(false);
  const [withChanges, setWithChanges] = useState(true);

  const info = editor.data;
  const active = Boolean(info && (info.building || info.scenes.some((s) => s.state !== "ready" || ["queued", "rendering"].includes(s.edit?.state ?? ""))));
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(editor.reload, 3000);
    return () => clearInterval(timer);
  }, [active, editor.reload]);

  if (!info || !scenes.data) {
    const error = editor.error ?? scenes.error;
    return <p className={error ? "banner" : "muted"}>{error ?? t("Loading…")}</p>;
  }
  const project = scenes.data.project;
  const header = (
    <>
      <PageHeader title={project.title} description={t("Scene by scene: watch, change and draw one scene again without making the whole video again.")} />
      <ProjectTabs id={id} current="editor" />
    </>
  );
  if (info.status === "none") {
    // What stands between this documentary and its first production.
    const { blocked, plan: planned } = scenes.data;
    const step = blocked
      ? { text: serverText(blocked), link: `#/project/${id}`, label: t("Go to the script") }
      : !planned || planned.stale
        ? { text: t("The scenes have not been planned yet."), link: `#/project/${id}/scenes`, label: t("Go to the scenes") }
        : planned.status !== "done"
          ? { text: t("The scenes are still being planned."), link: `#/project/${id}/scenes`, label: t("Go to the scenes") }
          : { text: t("The scenes are planned. Choose Produce video."), link: `#/project/${id}/scenes`, label: t("Go to the scenes") };
    return (
      <>
        {header}
        <section className="panel empty">
          <h2>{t("Produce the video first")}</h2>
          <p>{t("The editor shows the scenes of a video once its production has started.")}</p>
          <p>
            <strong>{t("Next step:")}</strong> {step.text} <a href={step.link}>{step.label}</a>
          </p>
        </section>
      </>
    );
  }

  const list = info.scenes;
  const selected = list.find((s) => s.key === chosen) ?? list.find((s) => s.edit) ?? list[0];
  const changed = list.filter((s) => s.edit);
  const toDraw = changed.filter((s) => s.edit!.state === "changed" || s.edit!.state === "failed");
  const drawing = changed.filter((s) => s.edit!.state === "queued" || s.edit!.state === "rendering");
  // A changed scene replaces its old drawing, so only unchanged ones need drawing again.
  const outdated = list.filter((s) => s.state === "outdated" && !s.edit);
  const needDrawing = new Set([...toDraw, ...outdated].map((s) => s.key));
  const ready = list.filter((s) => s.state === "ready").length;
  const plan = scenes.data.plan;
  const locked = info.building || plan?.status === "working";
  const planScene = plan?.scenes.find((s) => s.key === selected?.key);
  const hasChanges = changed.some((s) => s.edit!.clipUrl);
  /** What plays for a scene: the owner's drawn change when shown, otherwise what is in the video. */
  const clipOf = (scene: EditorSceneInfo) => (withChanges && scene.edit?.clipUrl) || scene.clipUrl;
  const at = selected ? list.indexOf(selected) : 0;
  const following = list.slice(at + 1).find((s) => clipOf(s));

  const draw = (keys?: string[]) => run(() => send("POST", `/projects/${id}/editor/render`, keys ? { keys } : {}));
  const rebuild = () => {
    const first = new Set([...needDrawing, ...drawing.map((s) => s.key)]).size;
    const note = first ? `${t("{n} changed scenes will be drawn first.", { n: first })}\n\n` : "";
    if (!window.confirm(`${note}${t("Make the video file again? Scenes that did not change are not drawn or narrated again. Joining the video and encoding its sound takes a few minutes.")}`)) return;
    void run(async () => {
      await send("POST", `/projects/${id}/editor/rebuild`, {});
      setChosen(undefined);
    });
  };
  const choose = (key: string) => {
    setChosen(key);
    setPlaying(true);
  };

  return (
    <>
      {header}
      {(failure ?? info.error) && (
        <p className="banner" role="alert">
          {failure ?? info.error}
        </p>
      )}
      {info.planError && <p className="pending">{t("Changes cannot be detected now: {why}", { why: info.planError })}</p>}

      {selected && (
        <section className="panel progress">
          <Viewer
            scene={selected}
            number={at + 1}
            clip={clipOf(selected) ?? null}
            nextClip={following ? clipOf(following) ?? null : null}
            transition={info.transitionSeconds}
            playing={playing}
            setPlaying={setPlaying}
            onAdvance={() => following && choose(following.key)}
            onStart={() => {
              const first = list.find((s) => clipOf(s));
              if (first) choose(first.key);
            }}
            hasChanges={hasChanges}
            withChanges={withChanges}
            setWithChanges={setWithChanges}
            busy={busy}
            locked={locked}
            onDraw={() => void draw([selected.key])}
          />
        </section>
      )}

      <section className="panel progress">
        <div className="editor-bar">
          <strong>{t("{done} of {total} scenes ready", { done: ready, total: list.length })}</strong>
          {info.building && <span className="pending">{t("The video is being produced. Scenes can be changed when it has finished.")}</span>}
          {changed.length > 0 && <span className="muted">{t("{n} scenes changed since the video was made", { n: changed.length })}</span>}
          {outdated.length > 0 && <span className="muted">{t("{n} scenes are in the video drawn with an older design", { n: outdated.length })}</span>}
          <span className="editor-actions">
            <button disabled={busy || info.building || needDrawing.size === 0} onClick={() => void draw()}>
              {t("Draw changed scenes ({n})", { n: needDrawing.size })}
            </button>
            <button className={changed.length + outdated.length ? "primary" : ""} disabled={busy || info.building || drawing.length > 0 || changed.length + outdated.length === 0} onClick={rebuild}>
              {t("Make the video file again")}
            </button>
            {drawing.length > 0 && <span className="pending">{t("{n} scenes are being drawn. The video file can be made when they are done.", { n: drawing.length })}</span>}
            {info.videoUrl && (
              <a href={info.videoUrl} target="_blank" rel="noreferrer">
                {t("Open the video file")}
              </a>
            )}
          </span>
        </div>

        {failure && (
          <p className="banner" role="alert">
            {failure}
          </p>
        )}
        {drawing.length > 0 && (
          <div className="scene-progress" role="status">
            <progress max={changed.length} value={changed.filter((s) => s.edit!.state === "ready").length} />
            <span>{t("{done} of {total} changed scenes drawn", { done: changed.filter((s) => s.edit!.state === "ready").length, total: changed.length })}</span>
          </div>
        )}
        <ol className="timeline" aria-label={t("Scenes")}>
          {list.map((scene, i) => (
            <Tile key={scene.key} scene={scene} number={i + 1} current={scene.key === selected?.key} onChoose={() => choose(scene.key)} />
          ))}
        </ol>
        <p className="muted">{t("A scene appears here as soon as it is drawn. Click one to play from it through the scenes after it, then change it below.")}</p>
      </section>

      {selected && planScene && plan && (
        <>
          <h2 className="chapter">{t("Change this scene")}</h2>
          <SceneCard id={id} number={list.indexOf(selected) + 1} scene={planScene} providers={scenes.data.videoProviders} reload={reload} locked={locked} />
        </>
      )}
    </>
  );
}

function Tile(props: { scene: EditorSceneInfo; number: number; current: boolean; onChoose: () => void }) {
  const { scene, number, current, onChoose } = props;
  const width = Math.max(112, Math.min(420, (scene.seconds ?? 8) * 9));
  const label = scene.edit ? EDITS[scene.edit.state] : STATES[scene.state];
  const item = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (current) item.current?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [current]);
  return (
    <li ref={item} style={{ width }}>
      <button
        type="button"
        className={`tile ${scene.edit ? `edit-${scene.edit.state}` : scene.state}${current ? " chosen" : ""}`}
        aria-pressed={current}
        aria-label={`${number}. ${scene.title}: ${label}`}
        onClick={onChoose}
      >
        <span className="frame">
          {scene.clipUrl ? <video src={`${scene.clipUrl}#t=1`} muted playsInline preload="metadata" tabIndex={-1} /> : <span className="muted">{label}</span>}
        </span>
        <span className="name">
          {number}. {scene.title}
        </span>
        <span className="state">{label}</span>
        {scene.edit?.state === "rendering" && <progress aria-label={label} />}
      </button>
    </li>
  );
}

function Viewer(props: {
  scene: EditorSceneInfo;
  number: number;
  clip: string | null;
  nextClip: string | null;
  transition: number;
  playing: boolean;
  setPlaying: (playing: boolean) => void;
  onAdvance: () => void;
  onStart: () => void;
  hasChanges: boolean;
  withChanges: boolean;
  setWithChanges: (value: boolean) => void;
  busy: boolean;
  locked: boolean;
  onDraw: () => void;
}) {
  const { scene, number, clip, nextClip, transition, playing, setPlaying, onAdvance, onStart, hasChanges, withChanges, setWithChanges, busy, locked, onDraw } = props;
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const handedOver = useRef<string | undefined>(undefined);

  // One video element for every scene, so full screen survives the change of scene. A new scene
  // starts by itself while the video is playing through.
  useEffect(() => {
    handedOver.current = undefined;
    const v = video.current;
    if (v && playing && clip) void v.play().catch(() => setPlaying(false));
  }, [clip]);

  // The narration starts a little into the clip; keep the two together.
  function sync() {
    const v = video.current;
    const a = audio.current;
    if (!v || !a) return;
    const at = v.currentTime - (scene.narrationOffset ?? 0);
    if (v.paused || at < 0) {
      if (!a.paused) a.pause();
      return;
    }
    if (a.paused) {
      a.currentTime = at;
      void a.play().catch(() => {});
    } else if (Math.abs(a.currentTime - at) > 0.25) a.currentTime = at;
  }

  // In the video the next scene fades in over the last moments of this one, so the next starts
  // there; each scene's own tail and lead would otherwise add a pause.
  function progress() {
    const v = video.current;
    sync();
    if (!v || !playing || handedOver.current === scene.key || !nextClip) return;
    const end = (scene.seconds ?? v.duration) - transition;
    if (v.currentTime >= end) {
      handedOver.current = scene.key;
      onAdvance();
    }
  }

  const edit = scene.edit;
  return (
    <>
      <h2>
        {number}. {scene.title}
      </h2>
      <p className="muted">
        {scene.chapter}, {scene.template}
        {scene.seconds !== null && `, ${t("{n} s", { n: scene.seconds.toFixed(1) })}`}
        {edit && `, ${EDITS[edit.state].toLowerCase()}`}
      </p>
      {clip ? (
        <video
          ref={video}
          className="viewer"
          src={clip}
          controls
          playsInline
          onPlay={() => {
            setPlaying(true);
            sync();
          }}
          onPause={() => {
            // The pause at the end of a scene is not the owner's.
            if (!video.current?.ended) setPlaying(false);
            sync();
          }}
          onSeeked={sync}
          onTimeUpdate={progress}
          onEnded={() => (nextClip ? onAdvance() : setPlaying(false))}
        />
      ) : (
        <p className="empty muted">{edit ? EDITS[edit.state] : STATES[scene.state]}</p>
      )}
      {scene.narrationUrl && <audio ref={audio} src={scene.narrationUrl} preload="auto" />}
      {nextClip && <video key={nextClip} src={nextClip} preload="auto" muted hidden />}
      <div className="actions">
        <button onClick={onStart}>{t("Play from the first scene")}</button>
        {hasChanges && (
          <button aria-pressed={withChanges} className={withChanges ? "primary" : ""} onClick={() => setWithChanges(!withChanges)}>
            {withChanges ? t("Showing your changes") : t("Showing the video as it is")}
          </button>
        )}
        {((edit && (edit.state === "changed" || edit.state === "failed")) || (!edit && (scene.state === "outdated" || scene.state === "failed"))) && (
          <button className="primary" disabled={busy || locked} onClick={onDraw}>
            {t("Draw this scene")}
          </button>
        )}
        {edit?.error && <span className="banner">{edit.error}</span>}
        {scene.error && <span className="banner">{scene.error}</span>}
      </div>
      {scene.sentences.length > 0 && <p className="narration">{scene.sentences.join(" ")}</p>}
    </>
  );
}
