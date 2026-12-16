# AI assistant access (MCP)

A [Model Context Protocol](https://modelcontextprotocol.io) server lets an assistant such as ChatGPT look at
the studio (projects, scripts, scene plans, costs, quality findings, saved YouTube analytics, the repository)
and queue work for the agent orchestrator (`docs/AGENTS.md`). **27 tools: 22 read, 5 act.** The 14 original
tools are read-only and unchanged. The action tools only create, queue or cancel agent tasks and ask the owner
for approval; they cannot approve anything, merge, publish, deploy, run shell commands, use a paid agent,
change configuration, call Google or see keys. Code: `src/mcp/`. Page: **AI Workspace** in the studio sidebar.

## Start

```sh
npm run mcp          # http://127.0.0.1:8787/mcp   (MCP_PORT changes the port)
```

Streamable HTTP, stateless (the official `@modelcontextprotocol/sdk`). It listens on loopback only
and refuses other `Host` or `Origin` values. It opens the same SQLite database as the studio; the
studio (`npm run ui`) does not need to be running (`tests/reach.test.ts` starts it alone and calls it);
only the AI Workspace page needs the studio. `GET /healthz`
reports that it is up.

## Connect the existing tunnel

The tunnel already exists; do not create another. Its ID is the value of `CONTROL_PLANE_TUNNEL_ID`
(OpenAI platform, Tunnels management); it is not stored in this repository. The demo server
(`tunnel-client run --embedded-stateless-mcp-stub …`) uses the same ID, so **stop it first**, then
with the runtime key in `CONTROL_PLANE_API_KEY` as before:

```sh
tunnel-client run --mcp.server-url url=http://127.0.0.1:8787/mcp \
  --control-plane.tunnel-id "$CONTROL_PLANE_TUNNEL_ID" --health.listen-addr 127.0.0.1:8788
```

The tunnel's health port is fixed at 8788 so the AI Workspace page can show "Tunnel ready"
(`/readyz`). To change it, set `TUNNEL_HEALTH_PORT` for the studio and use the same number in the
command; the page shows the exact command for the current value. Check by hand with
`curl http://127.0.0.1:8788/readyz`.

Order: `npm run mcp`, then the command above. Check with `tunnel-client doctor` using the same flags,
and in ChatGPT's connector settings refresh the connector so it lists the 27 tools (see *Restart and refresh* below). A call in the
AI Workspace log shows that the assistant reached the server through the tunnel.

## Tools: the 14 original read-only tools

| Tool | Reads | Needs |
| --- | --- | --- |
| `get_project_overview` | projects, stage, script/plan/render status, month spend | — |
| `get_channel_analytics` | `current` live channel counters (minutes old); report totals with period and download time, recent days, traffic, countries, video list | `youtube sync` (+ `youtube live` for `current`) |
| `get_video_analytics` | one upload: `current` live views/likes/comments, then report totals, first 1/7/28 days (each with its period), reach, sources, packages | `youtube sync` (+ `youtube live`) |
| `compare_videos` | 2–5 uploads side by side: live `current`, report lifetime and first 7 days with periods | `youtube sync` (+ `youtube live`) |
| `get_audience_retention` | retention curve in buckets, weakest stretches, linked scenes | retention rows, see below |
| `get_video_script` | outline or one chapter's text, version and approval status | a written script |
| `get_scene_timeline` | scenes with start, length, template, source | a scene plan; lengths after narration |
| `get_animation_inventory` | library counts by template and review status, reuse | — |
| `get_production_costs` | month vs limit, calls by purpose and model, clips, per-documentary cost | — |
| `get_video_quality_report` | findings recorded with the latest render | a render |
| `search_codebase` | text/regex matches (max 20 lines) | — |
| `read_project_file` | up to 150 lines (max 400) of an allowed file | — |
| `get_development_tasks` | open/done items from `docs/IMPROVEMENT_PLAN.md`, milestones | — |
| `get_recent_changes` | latest commits and uncommitted paths (no diffs) | git |

Answers are small JSON (a few hundred bytes to ~3 kB); one over 24 kB is refused with advice to ask
narrower. Tables use `columns` + `rows`. Money is USD from `config/pricing.json`.

## Agent tools (Phase 4)

| Tool | Kind | Annotations (read-only / destructive / idempotent) | What it does |
| --- | --- | --- | --- |
| `list_agents` | read | true / false / true | configured agents, models, billing, last known availability, routing, profiles |
| `get_agent_status` | read | true / false / true | orchestrator heartbeat and workers, emergency stop, task counts, **blocked reasons**, your task allowance |
| `list_tasks` | read | true / false / true | tasks newest first; filters; `nextCursor` paging |
| `get_task_status` | read | true / false / true | one task: state, agent/model/profile, why blocked, prerequisites, pending approvals, measured usage, last log lines |
| `get_task_result` | read | true / false / true | structured result; findings and files paged by `offset`/`limit` |
| `get_git_diff` | read | true / false / true | the diff a task produced: per-file stats and text, paged by characters; optional `file` |
| `get_task_artifact` | read | true / false / true | an artifact (diff, report, log) in slices; keys redacted |
| `get_usage_report` | read | true / false / true | tokens by agent; measured vs estimated; billed vs list-equivalent |
| `create_task` | action | false / false / true | creates a task (not started); provider, model and profile selectable; duplicates return the first task |
| `dispatch_task` | action | false / false / true | queues a task; a repeat reports `already_dispatched`; coding is held for the owner |
| `request_revision` | action | false / false / true | next round from the previous branch; repeats return the same round; iteration limit applies |
| `cancel_task` | action | false / **true** / true | stops an unfinished task and its agent |
| `request_approval` | action | false / false / true | asks the owner to approve running a task (`dispatch` only) |

Rules the code enforces (each has a test in `tests/agents-mcp.test.ts`):

- **Owner approval for external coding.** When the assistant asks to run a task of kind `implement` or `video`,
  `dispatch_task` records a pending approval and the task does not start until the owner approves it in the studio
  (AI Workspace, "Waiting for your approval"). The rule applies to who asks, so it also holds for tasks the owner
  created. Read-only kinds (research, review, summarize) start at once.
- **Nothing to grant, merge or spend.** No tool approves, merges, publishes, deploys, runs a shell or selects a paid
  fallback. `request_approval` accepts only `dispatch`. A merge request is created by the orchestrator after an
  approving review, and a paid-agent request by the router; only the owner can grant either, in the studio. A test
  follows the import graph and fails if anything under `src/mcp` can reach `decide.ts`, `config-write.ts`, the
  orchestrator, the adapters or worktree code.
- **Execution profiles.** `read_only`, `edit`, `edit_and_test`. Only `implement` may edit. There is no profile with a
  free shell: the test profile permits only the project's typecheck and test commands.
- **Providers and models.** `agent` and `model` pin a provider; it must be enabled. A per-token provider still needs
  the owner's approval for that task. Defaults come from the owner's routing rules.
- **No duplicates.** An identical task within 15 minutes, or the same `idempotencyKey`, returns the existing task.
  Dispatch and revision are idempotent; concurrent dispatches queue one job.
- **Limits.** At most 10 open and 30 new tasks per hour from the assistant (`remoteLimits` in the agents settings).
- **Emergency stop.** While on, `dispatch_task` is refused, `create_task` warns, running agents are killed and
  `get_agent_status` says so. No tool can switch it off.
- **Switches.** The AI Workspace has a master switch for the five action tools besides the per-tool switches.
  Switched-off tools disappear from the tool list and refused calls are logged.

## Restart and refresh

Code changes need a restart of the process that runs them: the MCP server for tool changes, the orchestrator for agent
behaviour, the studio (`npm run ui`) for approval buttons and routes. Phase 4 adds no database migration.

1. Stop the old processes with Ctrl+C in their terminals: `npm run mcp` and `npm run agents`. Leave
   `tunnel-client` running; it forwards to `http://127.0.0.1:8787/mcp` and normally reconnects on its own.
   (If calls still fail after step 3, restart it with the command in *Connect the existing tunnel*; this has not
   been verified for every tunnel-client version.) Running agent tasks resume on the next orchestrator start.
2. Start, each in its own terminal, from the repository root:
   ```sh
   npm run mcp          # prints "MCP server: ... (27 tools, 5 of them actions, loopback only)"
   npm run agents       # prints each adapter's availability, the repository and "Workers: 2"
   npm run ui           # only if the studio was running or needs the new approval page (rebuilds the web app)
   ```
3. Check locally: `curl -s http://127.0.0.1:8787/healthz` shows `"tools":27`. In the studio, AI Workspace shows
   "Server running" and, under Agents, "Orchestrator running".
4. Refresh the connector in ChatGPT: open the connector's settings and use its refresh/reconnect action so ChatGPT
   asks the server for `tools/list` again, then start a **new chat** (an existing chat may keep its old tool list). The
   exact screens differ between ChatGPT versions. Ask it to call `get_agent_status`; it should show
   `orchestrator.running: true`. If it still lists 14 tools, remove and re-add the connector with the same tunnel.
5. If the five action tools are missing but 22 are listed, switch them on in AI Workspace ("Switch on task actions").
6. A task that does not move: `get_agent_status` lists the reason (orchestrator not running, waiting for approval,
   waiting for prerequisites, no agent available, emergency stop).

## Current counters versus reports

`current` blocks are Data API counters from `youtube live` (see docs/YOUTUBE.md): lifetime to `retrievedAt`,
`null` when YouTube does not supply a value. Everything else is a saved report with `from`, `to` and
`retrievedAt` and is delayed by days. The two are never combined, and no MCP tool contacts Google or triggers a refresh.

## Limits of the data (not implementable yet)

- **Retention** (`get_audience_retention`): YouTube returns no rows for low-volume videos. On the
  current channel every upload is below that threshold, so the tool answers `available: false`
  with the reason. Scene links also need the upload linked to a render (`youtube link`).
- **First 1/7/28 days** are empty until each video reaches that age.
- **Impressions and CTR** need the Reporting API reach job (`youtube enable-reach`; about 48 hours
  to deliver). `get_video_analytics` and `get_channel_analytics` return `reach.state`:
  `unavailable` (no job, or no row for this video), `pending` (job exists, nothing delivered),
  `stale` (newest data over 5 days old) or `ok`, with a reason and the as-of date; `daily` holds
  up to 14 days of impressions and CTR. Traffic-source splits appear only as the combined
  report's own columns (`reach.breakdown`), exactly as Google sent them; none has been delivered yet.
  Retention uses the same states.
- **Loudness and peak** are not stored as numbers; only the quality findings' text carries them.
- **Approval of a finished video** is not recorded anywhere (see improvement plan item 1), so the
  quality tool says approval is separate.
- **Script and scene plan** exist only for documentaries written or planned in the studio; older
  imported projects (for example "The Shortcut") report `available: false`.
- **Tunnel status** cannot be read from the tunnel client (it uses a random health port); the page
  shows the server state and the time of the last call instead.

## What an assistant can never see

`read_project_file` and `search_codebase` are confined to `src`, `web/src`, `tests`, `docs`,
`config`, `scripts`, `drizzle` and a few top-level files. Never served: the data directory
(database, `secrets.json`, `youtube.ytvault`, media), `.env*`, `client_secret*`, `*token*.json`,
keys and certificates, `node_modules`, `.git`, binary files, files over 1 MB, and links that lead
outside the repository. Key-like text in answers and in the log is replaced with `[redacted]`. No
tool returns credentials: YouTube data comes from saved reports, never from the vault.

## AI Workspace page

- **Availability:** a master switch; off means tools/list is empty and calls are refused (and logged).
- **Tools:** one switch each; takes effect on the next request, no restart.
- **Connection:** endpoint, whether the server answers, last call, and both commands above.
- **Context exports:** copies a compact Markdown snapshot (overview, channel, costs, development) for
  a chat with no connection. API: `GET /api/v1/ai/export?kind=…&project=…`.
- **Tool-call log:** time, tool, result, answer size, shortened and redacted arguments (newest 2,000
  kept; table `mcp_calls`, migration 0009).

Settings live in the `settings` table (`mcp`); the server writes a heartbeat to `mcp-status`.
Tests: `tests/mcp.test.ts`, `tests/agents-mcp.test.ts`. To add a read tool, add it to `READ_TOOLS` in `src/mcp/tools.ts`: read-only,
compact, and covered by a test.
