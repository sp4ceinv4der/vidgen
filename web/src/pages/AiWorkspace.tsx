import { useEffect, useState } from "react";
import { API, type AiWorkspaceInfo } from "../../../src/server/contract.ts";
import { PageHeader } from "../components/PageHeader.tsx";
import { date } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { send } from "../lib/send.ts";
import { useAction } from "../lib/useAction.ts";
import { useResource } from "../lib/useResource.ts";

const time = (at: number | null) => (at ? new Date(at).toLocaleString() : "—");

function Command({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="prompt">
    <strong>{label}</strong>
    <div className="actions"><code>{text}</code>
      <button onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}>{copied ? t("Copied") : t("Copy")}</button></div>
  </div>;
}

export function AiWorkspace() {
  const { data, reload, error } = useResource<AiWorkspaceInfo>("/ai");
  const { busy, failure, run } = useAction(reload);
  const [note, setNote] = useState<string>();
  // The studio cannot see the separate MCP process, so refresh now and then.
  useEffect(() => {
    const timer = window.setInterval(reload, 10_000);
    return () => window.clearInterval(timer);
  }, [reload]);

  const approvals = useResource<{ id: string; taskId: string; action: string; detail: string; title: string; requestedBy: string }[]>("/ai/agents/approvals");
  const orchestrator = useResource<{ running: boolean; emergencyStop: boolean; heartbeatAgeSec: number | null; workers: { configured: number; active: number }; start: string | null }>("/ai/agents/status");
  const decide = (id: string, decision: "granted" | "denied") => run(async () => { await send("POST", `/ai/agents/approvals/${id}`, { decision }); approvals.reload(); });
  const stop = (on: boolean) => run(async () => { await send("PUT", "/ai/agents/emergency-stop", { on }); orchestrator.reload(); });
  useEffect(() => {
    const timer = window.setInterval(() => { approvals.reload(); orchestrator.reload(); }, 5_000);
    return () => window.clearInterval(timer);
  }, [approvals.reload, orchestrator.reload]);

  async function copyExport(kind: string) {
    const response = await fetch(`${API}/ai/export?kind=${kind}`);
    if (!response.ok) throw new Error(t("The server answered {status}.", { status: response.status }));
    await navigator.clipboard.writeText(await response.text());
    setNote(t("Copied the {kind} export. Paste it into the chat.", { kind }));
  }

  return <>
    <PageHeader title={t("AI Workspace")} description={t("Access for an AI assistant such as ChatGPT. It can read studio data and queue agent tasks; it cannot approve, merge, publish, spend money or see keys.")} />
    {error && <p role="alert">{error}</p>}
    {failure && <p role="alert">{failure}</p>}
    {data && <>
      <section className="panel prompt">
        <h2>{t("Availability")}</h2>
        <p>
          <span className={`tag ${data.enabled ? "tag-ok" : "tag-idle"}`}>{data.enabled ? t("Assistants may read") : t("Switched off")}</span>{" "}
          <span className={`tag ${data.server.reachable ? "tag-ok" : "tag-wait"}`}>{data.server.reachable ? t("Server running") : t("Server not running")}</span>{" "}
          <span className={`tag ${data.tunnel.ready ? "tag-ok" : data.tunnel.running ? "tag-wait" : "tag-idle"}`}>{data.tunnel.ready ? t("Tunnel ready") : data.tunnel.running ? t("Tunnel starting") : t("Tunnel not running")}</span>
        </p>
        <div className="actions">
          <button disabled={busy} className={data.enabled ? "" : "primary"} onClick={() => void run(() => send("PUT", "/ai/settings", { enabled: !data.enabled }))}>
            {data.enabled ? t("Switch off for assistants") : t("Switch on for assistants")}</button>
        </div>
        <div className="actions">
          <button disabled={busy || !data.enabled} onClick={() => void run(() => send("PUT", "/ai/settings", { actionsEnabled: !data.actionsEnabled }))}>
            {data.actionsEnabled ? t("Switch off task actions") : t("Switch on task actions")}</button>
          <span className="muted">{t("Task actions create, queue and cancel agent tasks. They can never approve, merge or publish.")}</span>
        </div>
        <p className="muted">{t("Switching off takes effect on the next request. The server keeps running and every refused call is logged.")}</p>
      </section>

      <section className="panel prompt">
        <h2>{t("Agents")}</h2>
        {orchestrator.data && <p>
          <span className={`tag ${orchestrator.data.running ? "tag-ok" : "tag-wait"}`}>{orchestrator.data.running ? t("Orchestrator running") : t("Orchestrator not running")}</span>{" "}
          {orchestrator.data.emergencyStop && <span className="tag tag-bad">{t("Emergency stop")}</span>}{" "}
          <span className="muted">{t("Workers")}: {orchestrator.data.workers.active}/{orchestrator.data.workers.configured}</span>
          {orchestrator.data.start && <> · <code>{orchestrator.data.start}</code></>}
        </p>}
        <div className="actions">
          <button disabled={busy} className={orchestrator.data?.emergencyStop ? "primary" : ""} onClick={() => void stop(!orchestrator.data?.emergencyStop)}>
            {orchestrator.data?.emergencyStop ? t("Resume agents") : t("Emergency stop")}</button>
        </div>
        <h3>{t("Waiting for your approval")}</h3>
        {approvals.data?.length ? approvals.data.map((a) => <div key={a.id} className="prompt">
          <strong>{a.title}</strong> <span className="tag tag-idle">{a.action}</span>
          <div className="muted">{a.detail} · {a.requestedBy}</div>
          <div className="actions">
            <button className="primary" disabled={busy} onClick={() => void decide(a.id, "granted")}>{t("Approve")}</button>
            <button disabled={busy} onClick={() => void decide(a.id, "denied")}>{t("Deny")}</button>
          </div>
        </div>) : <p className="muted">{t("Nothing is waiting.")}</p>}
      </section>

      <section className="panel prompt">
        <h2>{t("Connection")}</h2>
        <p>{t("Endpoint")}: <code>{data.server.url}</code> · {t("Last call")}: {time(data.lastCallAt)}
          {data.server.startedAt && <> · {t("Running since")} {time(data.server.startedAt)}</>}</p>
        <p className="muted">{t("The tunnel client is a separate program. Its health port is {port} (TUNNEL_HEALTH_PORT changes it). A call in the log below shows that the assistant reached this server through it.", { port: data.tunnel.port })}</p>
        <Command label={t("Start the server")} text={data.commands.start} />
        <Command label={t("Connect the existing tunnel (stop the demo server first)")} text={data.commands.tunnel} />
      </section>

      <section className="panel channel-list">
        <h2>{t("Tools")}</h2>
        <table>
          <thead><tr><th>{t("Tool")}</th><th>{t("On")}</th><th>{t("Calls")}</th><th>{t("Last call")}</th></tr></thead>
          <tbody>{data.tools.map((tool) => <tr key={tool.name}>
            <td><strong>{tool.name}</strong> <span className="tag tag-idle">{tool.group}</span>{tool.action && <> <span className={`tag ${tool.destructive ? "tag-bad" : "tag-wait"}`}>{tool.destructive ? t("action, can cancel work") : t("action")}</span></>}
              <div className="muted">{tool.description}</div></td>
            <td><input type="checkbox" aria-label={tool.name} checked={tool.enabled} disabled={busy || !data.enabled || (tool.action && !data.actionsEnabled)}
              onChange={(e) => void run(() => send("PUT", `/ai/tools/${tool.name}`, { enabled: e.target.checked }))} /></td>
            <td>{tool.calls}</td><td>{time(tool.lastCallAt)}</td>
          </tr>)}</tbody>
        </table>
      </section>

      <section className="panel prompt">
        <h2>{t("Context exports")}</h2>
        <p className="muted">{t("Copy a compact snapshot to paste into a chat that has no connection.")}</p>
        <div className="actions">{data.exports.map((x) =>
          <button key={x.id} disabled={busy} onClick={() => void run(() => copyExport(x.id))}>{t("Copy")} · {x.title}</button>)}</div>
        {note && <p role="status">{note}</p>}
      </section>

      <section className="panel channel-list">
        <h2>{t("Tool-call log")}</h2>
        <div className="actions prompt">
          <button disabled={busy || !data.calls.length} onClick={() => void run(() => send("DELETE", "/ai/calls"))}>{t("Clear the log")}</button>
          <span className="muted">{t("Arguments are shortened and key-like text is removed. Size is the answer returned to the assistant.")}</span>
        </div>
        <table>
          <thead><tr><th>{t("Time")}</th><th>{t("Tool")}</th><th>{t("Result")}</th><th>{t("Size")}</th><th>{t("Arguments")}</th></tr></thead>
          <tbody>{data.calls.map((call) => <tr key={call.id}>
            <td>{date(call.at)} {new Date(call.at).toLocaleTimeString()}</td><td>{call.tool}</td>
            <td><span className={`tag ${call.status === "ok" ? "tag-ok" : call.status === "error" ? "tag-bad" : "tag-wait"}`}>{call.status}</span>
              {call.error && <div className="muted">{call.error}</div>}</td>
            <td>{(call.bytes / 1000).toFixed(1)} kB · {call.ms} ms</td><td><code>{call.args}</code></td>
          </tr>)}</tbody>
        </table>
        {!data.calls.length && <p className="prompt muted">{t("No calls yet.")}</p>}
      </section>
    </>}
  </>;
}
