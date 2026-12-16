import { useState } from "react";
import type { ChannelOverview, LiveCounters } from "../../../src/server/contract.ts";
import { PageHeader } from "../components/PageHeader.tsx";
import { t } from "../lib/i18n.ts";
import { API } from "../../../src/server/contract.ts";
import { useResource } from "../lib/useResource.ts";

const show = (value: unknown) => value == null || value === "" ? "—" : String(value);

function RetentionPlot({ intervals }: { intervals: ChannelOverview["videos"][number]["intervals"] }) {
  const peak = Math.max(1, ...intervals.map((i) => Number(i.watched) || 0));
  const length = Math.max(...intervals.map((i) => i.to));
  if (!intervals.length || !length) return null;
  return <svg viewBox="0 0 800 125" role="img" aria-label={t("Watch ratio")} className="channel-plot">
    <path d="M0 120H800" stroke="var(--line)" />
    {intervals.map((i) => {
      const height = Number(i.watched) / peak * 110;
      return <rect key={i.from} x={800 * i.from / length} y={120 - height}
        width={Math.max(1, 800 * (i.to - i.from) / length - 1)} height={height} fill="var(--action)">
        <title>{i.from.toFixed(1)}–{i.to.toFixed(1)}s · {show(i.watched)} · {i.scenes.map((s) => s.id).join(", ")}</title>
      </rect>;
    })}
  </svg>;
}

const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString() : "—");

/** Current Data API counters. Deliberately a separate panel: these are not the delayed, date-ranged reports below. */
function CurrentCounters() {
  const { data, reload } = useResource<LiveCounters>("/youtube/live");
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setBusy(true);
    try { await fetch(`${API}/youtube/live/refresh`, { method: "POST" }); } finally { setBusy(false); }
    reload();
    // The terminal process answers within its poll interval; look again shortly.
    window.setTimeout(reload, 7_000);
  };
  const saveInterval = async (intervalMinutes: number) => {
    await fetch(`${API}/youtube/live/settings`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ intervalMinutes }) });
    reload();
  };
  if (!data) return null;
  const { state, channel } = data;
  return <section className="panel channel-list">
    <h2>{t("Current counters")}</h2>
    <p className="muted">{t("Live lifetime totals from the YouTube Data API, minutes old. They are not date-ranged and are separate from the delayed reports below.")}</p>
    <div className="actions">
      <button className="primary" disabled={busy || state.refreshPending || !state.running} onClick={refresh}>{t("Refresh now")}</button>
      <label>{t("Every")} <select value={state.intervalMinutes} onChange={(e) => saveInterval(Number(e.target.value))}>
        {[5, 15, 30, 60].map((n) => <option key={n} value={n}>{n} {t("min")}</option>)}
      </select></label>
      <span role="status">{state.running ? (state.refreshPending ? t("Refresh requested…") : t("Live sync running")) : t("Live sync not running")}</span>
    </div>
    {!state.running && <p>{t("Start it in a terminal:")} <code>{state.start}</code></p>}
    {state.lastError && <p role="alert">{state.lastError}</p>}
    <p className="muted">{t("Retrieved")} {when(channel?.retrievedAt)} · {t("Quota used today by live sync")}: {state.quotaUnitsToday}</p>
    {channel ? <p>{t("Subscribers")} <strong>{show(channel.subscribers)}</strong>{channel.subscribersHidden && ` (${t("hidden")})`} · {t("Views")} <strong>{show(channel.views)}</strong> · {t("Videos")} <strong>{show(channel.videos)}</strong></p>
      : <p>{t("No counters yet.")}</p>}
    {data.videos.length > 0 && <table>
      <thead><tr><th>{t("Video")}</th><th>{t("Views")}</th><th>{t("Likes")}</th><th>{t("Comments")}</th><th>{t("Retrieved")}</th></tr></thead>
      <tbody>{data.videos.map((v) => <tr key={v.id}>
        <td><a href={"https://www.youtube.com/watch?v=" + v.id} target="_blank" rel="noreferrer">{v.id}</a>{!v.inventoried && <span className="muted"> · {t("new, not yet synced")}</span>}
          {v.notReturnedSince && <span className="muted"> · {t("not returned by YouTube since")} {when(v.notReturnedSince)}</span>}</td>
        <td>{show(v.views)}</td><td>{show(v.likes)}</td><td>{show(v.comments)}</td><td>{when(v.retrievedAt)}</td>
      </tr>)}</tbody>
    </table>}
  </section>;
}

export function Channel() {
  const [age, setAge] = useState(7);
  const { data, reload, error } = useResource<ChannelOverview>("/youtube?age=" + age);
  const stats = data?.totals?.stats;
  return <>
    <PageHeader title={data?.channel?.title ?? t("Channel")} description={t("Read-only YouTube reports saved locally. Run youtube sync to update them.")} />
    <div className="actions">
      {[1, 7, 28].map((n) => <button key={n} aria-pressed={age === n} className={age === n ? "primary" : ""}
        onClick={() => setAge(n)}>{t("First {n} full days", { n })}</button>)}
      <button onClick={reload}>{t("Reload reports")}</button>
    </div>
    <CurrentCounters />
    {error && <p role="alert">{error} {t("Check authorization and run youtube sync.")}</p>}
    {!error && data && !data.channel && <section className="panel empty">
      <h2>{t("Connect from the terminal")}</h2>
      <code>npm run cli -- youtube auth</code><br />
      <code>npm run cli -- youtube sync</code>
    </section>}
    {data?.channel && data.age === age && <>
      <section className="panel prompt">
        <h2>{t("YouTube channel totals")} · {data.totals?.start} – {data.totals?.end}</h2>
        <p className="muted">{t("Saved report, delayed by days")}</p>
        <p>{t("Views")} <strong>{show(stats?.views)}</strong> · {t("Minutes watched")} <strong>{show(stats?.estimatedMinutesWatched)}</strong>
          {" · "}{t("Subscribers gained / lost")} <strong>{show(stats?.subscribersGained)} / {show(stats?.subscribersLost)}</strong></p>
      </section>
      <div className="channel-sources">
        {([["insightTrafficSourceType", t("Traffic sources"), data.traffic], ["country", t("Viewer countries"), data.countries]] as const)
          .map(([key, label, report]) => report && <section key={key} className="panel channel-list">
            <h2>{label} · {report.start} – {report.end}</h2>
            <table>
              <thead><tr><th>{label}</th><th>{t("Views")}</th><th>{t("Minutes watched")}</th></tr></thead>
              <tbody>{report.rows.slice(0, 5).map((r, i) => <tr key={i}><td>{show(r[key])}</td><td>{show(r.views)}</td><td>{show(r.estimatedMinutesWatched)}</td></tr>)}</tbody>
            </table>
          </section>)}
      </div>
      <p className="muted">{t("Compare matching formats. Age excludes the publication day and uses Pacific dates. Recent data can be incomplete.")}</p>
      <section className="panel channel-list">
        <table>
          <thead><tr><th>{t("Video and window")}</th><th>{t("Views")}</th><th>{t("Minutes watched")}</th><th>{t("Average viewed (%)")}</th><th>{t("Subscribers gained / lost")}</th></tr></thead>
          <tbody>{data.videos.map((video) => {
            const row = video.period?.stats;
            return <tr key={video.id}>
              <td><a href={"https://www.youtube.com/watch?v=" + video.id} target="_blank" rel="noreferrer">{video.title}</a>
                <div className="muted">{video.format} · {video.period ? video.period.start + " – " + video.period.end : "—"}</div>
                {video.period?.provisional && <strong>{t("Provisional")}</strong>}</td>
              <td>{show(row?.views)}</td><td>{show(row?.estimatedMinutesWatched)}</td><td>{show(row?.averageViewPercentage)}</td>
              <td>{show(row?.subscribersGained)} / {show(row?.subscribersLost)}</td>
            </tr>;
          })}</tbody>
        </table>
      </section>
      <h2>{t("Review by video")}</h2>
      {data.videos.map((v) => <details className="panel channel-list" key={v.id}>
        <summary>{v.title}</summary>
        <div className="prompt">
          <p><strong>{t("Latest daily reach")}</strong> · {v.reach?.date ?? "—"} · {t("Impressions")} {show(v.reach?.stats?.video_thumbnail_impressions)} · CTR {show(v.reach?.stats?.video_thumbnail_impressions_ctr)}</p>
          <p><strong>{t("Suggested referrers")}</strong> · {v.suggested?.start} – {v.suggested?.end}</p>
          <div className="actions">{v.suggested?.rows.map((r, i) =>
            <a key={i} href={"https://www.youtube.com/watch?v=" + encodeURIComponent(show(r.insightTrafficSourceDetail))} target="_blank" rel="noreferrer">
              {show(r.insightTrafficSourceDetail)} · {show(r.views)} {t("Views")}</a>)}</div>
          <strong>{t("Flibustier review suggestions and scene links are local, independent of YouTube.")}</strong>
          {v.reviews.map((review) => <p key={review}>{review}</p>)}
          <details>
            <summary>{t("Observed packages")}</summary>
            {v.packages.map((p) => <p key={p.observed}>{new Date(p.observed).toLocaleString()} · {p.title} · {p.thumbnail?.slice(0, 12) ?? "—"}</p>)}
          </details>
          {v.render ? <details>
            <summary>{t("Retention by interval and overlapping scenes")}</summary>
            <RetentionPlot intervals={v.intervals} />
            <table><thead><tr><th>{t("Seconds")}</th><th>{t("Scene IDs")}</th><th>{t("Watch ratio")}</th><th>{t("Relative retention")}</th></tr></thead>
              <tbody>{v.intervals.map((i) => <tr key={i.from}><td>{i.from.toFixed(1)}–{i.to.toFixed(1)}</td>
                <td>{i.scenes.map((s) => s.id + " " + s.template).join(", ")}</td><td>{show(i.watched)}</td><td>{show(i.relative)}</td></tr>)}</tbody>
            </table>
          </details> : <code>npm run cli -- youtube link {v.id} &lt;render-id&gt;</code>}
        </div>
      </details>)}
    </>}
  </>;
}
