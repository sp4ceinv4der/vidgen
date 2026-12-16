# Agent orchestration (phases 0–5: protocol, Claude and Codex adapters, orchestrator, MCP tools)

Status: protocol, schema, store, Claude CLI adapter, worktrees, artifacts and the orchestrator exist.
Codex adapter: `src/agents/adapters/codex-cli.ts` (see "Codex" below). Not yet: API adapters, the full agents UI (the AI Workspace page has the
approval list, emergency stop and orchestrator state only). MCP tools: see `docs/MCP.md` ("Agent tools", "Restart and refresh").

## Run it

```sh
npm run agents                                   # the orchestrator process (separate from the studio and from MCP)
npm run cli -- agents model claude-cli haiku     # choose the model; empty means the CLI's own default
npm run cli -- agents pair --title "Fix X" --goal "..." --accept "..." --dispatch   # implement + independent review
npm run cli -- agents create --kind research --title "..." --goal "..." --dispatch
npm run cli -- agents list | show <id> | cancel <id> | usage | config
npm run cli -- agents stop | resume              # emergency stop: kills running agents, starts nothing
```

Approvals (dispatch of a ChatGPT-requested coding task, merge, paid fallback) are granted only in the studio:
`GET /api/v1/ai/agents/approvals`, `POST /api/v1/ai/agents/approvals/:id` (loopback Host/Origin only).
Merging is never done by code: an approved review only creates a pending `merge` request for the owner.

## Phase 4 additions

- `src/agents/requests.ts` – `dispatch`, `cancel`, `revise`, shared by the orchestrator, the CLI and MCP (approval for remote
  coding, emergency stop, duplicate protection live here, once).
- `src/agents/status.ts` – orchestrator heartbeat (written every ~2 s to `settings["agents-status"]`, alive if under 15 s old),
  adapter availability, `blockedReason` for every non-moving task.
- `src/agents/config-write.ts` – the only module that writes agent configuration; `config.ts` is read-only. MCP can import the latter.
- Execution profiles (`read_only`, `edit`, `edit_and_test`) in the protocol; the Claude adapter maps them to tool allowlists.
- `src/mcp/agent-tools.ts` – the 13 tools. `remoteLimits` bounds what the assistant may queue.
- The approval rule keys on who asks for execution: an assistant-requested `implement` or `video` task waits for the owner.

## How a task runs

`created` -> `dispatchTask` -> job `agent.task` (existing queue) -> router picks agent and model from `settings["agents"]`
-> its own git worktree (tracked files only; detached for read-only kinds) -> adapter run -> changed files and diff measured
from git, diff saved as an artifact and committed on `agent/<id>` -> usage recorded -> worktree removed.
A review gets the diff by reference-sized attachment and a detached checkout of the author's branch, preferably another
agent. `changes_requested` creates a revision on the previous branch plus a new review, up to `maxIterations`; `approve`
requests a merge. A dependency that fails or is cancelled fails its dependants without running them.

- Concurrency: `maxConcurrency` (default 2, hard cap 4), read live. Retries: `maxRetries` for transient `unavailable` errors only;
  a restart does not use them (three crash recoveries per task are allowed on top).
- Never automatic: switching from a subscription to a per-token adapter (needs a granted `paid_fallback`), re-running a per-token
  call that was interrupted, retrying a timeout, crash or usage limit.
- Protected paths (`.env*`, secrets, keys, vault, data directory, `.git`) in an agent's changes stop the task as blocked, uncommitted.
- Status for the UI: `settings["agents-status"]` heartbeat; messages per task in `agent_messages`.

- `src/agents/adapters/types.ts` – adapter contract (`run`, `available`), `AdapterError` kinds; only `unavailable` is retryable.
- `src/agents/adapters/claude-cli.ts` – `claude -p`: prompt on stdin, JSON result, per-kind tool allowlist, subscription login required.
- `src/agents/adapters/process.ts` – scrubbed environment (no API keys), timeout/cancel, process-tree kill, no shell.
- `src/agents/worktree.ts` – one worktree + branch per task under `<data>/agent-worktrees/`; allowlisted repos; never merges.
- `src/agents/artifacts.ts`, `prompt.ts`, `report.ts` – file-backed outputs, compact prompt with a context budget, report schemas.
- Live check: `AGENTS_LIVE=1 node --test --test-name-pattern=LIVE tests/agents-adapter.test.ts` (uses real quota, haiku).

- `src/agents/protocol.ts` – zod task protocol (spec, result, usage, approvals, configuration).
- `src/agents/store.ts` – tasks, dependencies, revisions, usage report, approval *requests*. The only agents module MCP may import.
- `src/agents/decide.ts` – granting approvals. Studio routes only; a test fails if `src/mcp` imports it.
- `src/agents/config.ts` – `settings["agents"]`: 2 workers, repo allowlist `["."]`, paid adapters off, `allowPaidFallback` is the literal `false`.
- Tables (migration 0010): `agent_tasks`, `agent_task_deps`, `agent_sessions`, `agent_artifacts`, `agent_approvals`, `agent_usage`, `agent_messages`.

## CLI findings (2026-12-16, Claude Code 2.1.345, Codex CLI 0.178.0)

- Claude: `claude -p <prompt> --output-format json --permission-mode acceptEdits --allowedTools "Read Edit" --model <m> --max-turns N`
  with stdin closed, run inside a worktree. Edits the file, returns `session_id`, `usage`, `total_cost_usd`
  (`costBasis: "list"`, so a list-price equivalent, not a charge) and `permission_denials`.
  `--resume <session_id>` continued the same session. `--json-schema` gives structured output.
- Codex: `codex exec <prompt> --json --sandbox workspace-write -o <file>` with stdin closed emits JSONL
  (`thread.started`, `turn.failed`). `codex exec resume` exists. Phase 0 could not test a model turn ("out of
  credits"); the account works since phase 5.
- Both ran with `ANTHROPIC_*`/`OPENAI_*` variables removed; neither had any set. Adapters must keep stripping them.

## Codex (phase 5)

Adapter `codex-cli`, subscription billing, signed in with the owner's ChatGPT account (`codex login status`
must say ChatGPT; an API-key login is refused). It never reads `~/.codex/auth.json`, and `OPENAI_*`/`CODEX_*_KEY`
variables are removed from the child's environment.

- Command: `codex exec [resume <thread>] --json --skip-git-repo-check --ignore-user-config -c sandbox_mode=… -c approval_policy="never" -c model_reasoning_effort=… [-m model] -`
  with the prompt on stdin, run in the task worktree. The user's `config.toml` is ignored so it cannot widen the sandbox.
- Profiles: `read_only` → `read-only`; `edit` and `edit_and_test` → `workspace-write` with network off. Codex has
  no command allow-list, so unlike Claude `edit_and_test` is not "these commands only": it is "writes inside the
  worktree only, no network". Non-implement kinds (including `video`) are always `read-only`.
- Approvals: policy `never`, so Codex refuses what the sandbox forbids instead of asking. The bypass flag is never passed.
- JSONL is parsed as it arrives: `thread.started` → session id (used for `resume`), the last `agent_message` is the
  report (a JSON object checked against the same schema as Claude's; anything else is `blocked`), `turn.completed`
  usage is summed (`measured`; input excludes the cached part, which is stored separately; no price, `costBasis: none`).
  `turn.failed`/`error` become `limit` (credits, usage limit, 429), `auth` or `crash`. None retry.
- Settings: `npm run cli -- agents model codex-cli gpt-… --effort high` (effort: minimal, low, medium, high, xhigh; default
  medium, because the owner's own config says high); `npm run cli -- agents prefer implement codex-cli claude-cli`
  (also `review`, `research`, `summarize`). A single task can pin `agent: "codex-cli"` in `create_task`.
- Tests: `tests/agents-codex.test.ts` with `tests/fixtures/fake-codex.mjs` (no network, no allowance).

## Owner verification of a Codex commit

A finished Codex implementation can have a measured diff and commit even if its
sandbox checks were blocked. Review the diff and the full commit from
`get_task_result` or the local task report. The task outcome and agent-reported
tests describe the agent run. The separate `verification` field describes the
latest owner run for that exact commit. An absent or blocked result is unverified.

From the trusted studio checkout, with its normal task database selected, the
owner approves the reviewed commit by running:

```sh
npm run cli -- agents verify TASK_ID FULL_COMMIT_SHA
```

Native verification uses Node 24+ and the studio checkout's installed
`node_modules`. The checkout's lockfile must match the verified commit.
Provision dependencies, FFmpeg, Kokoro models and Playwright Chromium in advance
for integration coverage. Set `DOCUMENTARY_MODEL_DIR` and
`PLAYWRIGHT_BROWSERS_PATH` to local cache directories if needed. The verifier
does not install dependencies.

The runner checks out only the recorded commit in a temporary detached Git
worktree. It uses a small environment allowlist and a temporary home, temp and
data directory. It invokes both TypeScript checks and the Node TAP suite directly
without package lifecycle scripts. **Native verification is not a security
sandbox.** Reviewed code runs with the owner's filesystem and network permissions
and can reach shared dependencies. Review the full diff before invoking it.
Commits changing archive attributes or containing protected paths, symlinks or
submodules are blocked.

The optional legacy Docker backend is selected with
`--image sha256:LOCAL_IMAGE_ID`. It requires a trusted preloaded Linux image with
Node 24+, sh, tar, cmp, Git and FFmpeg. Place matching dependencies and lockfile in
`/opt/verification`, with provisioned models and browsers in its `models` and
`browsers` directories. Docker uses a read-only Git archive and disables container
networking and pulls.

The latest result records the exact commit, backend, timestamps, check statuses
and exit codes. Both checks must pass. Known loopback, Chromium and local
dependency errors are blocked when every failing TAP entry matches a recognized
restriction. MCP shows verification in `get_task_status` and `get_task_result`.
Owner verification records results independently of merge approval.

### Task completion events

Succeeded, failed and cancelled tasks get a durable `task-completed:<task-id>`
event. The orchestrator reconciles missing events from terminal tasks on startup
and subsequent sweeps. The existing MCP task status and result calls show the
event ID, finish time and delivery status.

Set `FLIBUSTIER_MACOS_NOTIFICATIONS=1` in the orchestrator's startup environment
to enable local macOS notifications. The notification contains only the terminal
status and a short task ID. Delivery is best effort and a failed notification
does not affect the task. The delivery record is claimed before invoking macOS.
If the process stops mid-delivery, the event stays marked `attempted` and is
never resent. With notifications disabled, the sweep records `disabled`.

## Dependent dispatch and Codex routing

Dispatch records the request before waiting for prerequisites. Once the owner
has granted any required dispatch approval, the orchestrator reconciles durable
completion records as tasks finish and on startup. A failed or cancelled
prerequisite blocks the dependent. Repeated dispatch and reconciliation share
the same queue idempotency key. The emergency stop pauses reconciliation.

Use `npm run cli -- agents create --title ... --goal ... --depends-on <id> --dispatch`
with one `--depends-on` per prerequisite. For a dependency on another task's
implementation, verify the exact implementation commit with `agents verify`,
grant its merge approval in the studio, and merge it yourself. Then run
`npm run cli -- agents baseline <dependent-id> <full-baseline-sha>` from the local
checkout. This records the owner's explicit baseline selection after checking
local ancestry, exact prerequisite verification and merge approval. The SHA
must contain the verified commits and already be in the local checkout's
history. Squash and rebase integrations that discard those commit IDs cannot
satisfy this ancestry check. Review of its own implementation and revision
rounds use their existing isolated branch workflow.

Configure a kind or kind/complexity pair with
`agents prefer implement codex-cli --complexity high --effort medium`.
`--model <id>` pins the first candidate. The task's `--agent`, `--model` and
`--effort` take precedence over routing defaults. Codex uses its own model
default when a model is omitted. For an explicit pin, the worker checks the
model and effort pair against `codex debug models --bundled` before exec.
An unavailable catalog rejects a pin. This uses the installed CLI without
refreshing the catalog. Usage labels an undisclosed default model as
`(tool default)`.

Codex defaults to low effort. The owner can raise the ceiling with
`agents effort-cap medium` and opt particular routes or tasks into higher
effort within that ceiling. Failures never raise effort or trigger a Claude
fallback. Per-token execution still requires a task-specific owner approval.

MCP `create_task` accepts an effort override. `dispatch_task` can return
`waiting` or `blocked`. `list_agents` exposes routing and the effort ceiling,
`get_task_status` shows blocking reasons, the confirmed SHA and resolved
effort, and usage reports group by model and effort. Only the local owner CLI
can confirm a merged baseline.

## Production handoff v1

A `video` agent works in its detached, read-only checkout. It returns a single
`handoff` object in a successful report. The orchestrator validates the proposal,
saves normalized JSON in the studio artifact store and returns a `file` reference
marked `production-handoff-v1`. A report without this reference has no importable
plan. The agent never selects a file path, project, voice, provider or command.

### Activate and prepare

After owner review and integration, use the trusted checkout with Node 24+,
installed dependencies and the same studio data directory for all processes.
No database migration or new connector tool is needed. Check outstanding work
before restarting because workers resume queued jobs. For managed processes run
`npm run studio:restart -- studio`, then `npm run studio:restart -- agents` and
`npm run studio:restart -- mcp`. For manual processes stop the previous instances
and run `npm run ui`, `npm run agents` and `npm run mcp` in separate terminals.
Use only one set of workers. Refresh the MCP connector for updated descriptions.

With agent actions enabled, call `create_task` with `kind: "video"`,
`agent: "codex-cli"`, a title, and a goal requesting a **production handoff**
based on supplied evidence. Name tracked evidence in `files`. Use `dispatch_task`
and approve dispatch locally in AI Workspace. Poll `get_task_status`, then use
`get_task_result` for the artifact UUID and `get_task_artifact` for redacted slices.
An explicit subscription CLI pin works without changing routing defaults.
The owner's equivalent local request is

```sh
npm run cli -- agents create --kind video --agent codex-cli --title "TITLE" --goal "Prepare a production handoff from the supplied evidence" --file RELATIVE_BRIEF_PATH --dispatch
npm run cli -- agents show TASK_ID
```

### Report format

Print the exact JSON Schema for the **value** of `handoff` without opening a
database by running `node src/cli.ts agents handoff-schema`. The source is
[src/planning/handoff.ts](../src/planning/handoff.ts). A minimal complete report
for illustration follows.

```json
{
  "outcome": "done",
  "summary": "A single illustrative counting scene.",
  "handoff": {
    "version": 1,
    "title": "Counting",
    "topic": "A worked example",
    "summary": "An illustration of doubling.",
    "facts": [],
    "chapters": [{
      "title": "A pair",
      "scenes": [{
        "title": "Doubling",
        "text": "Start with 2 dots. Double them to get 4.",
        "facts": [],
        "transition": "fade",
        "visual": {
          "template": "bars",
          "heading": "Doubling",
          "unit": "dots",
          "bars": [
            { "label": "Before", "value": 2, "cue": 0 },
            { "label": "After", "value": 4, "cue": 1 }
          ]
        }
      }]
    }]
  }
}
```

All handoff objects reject unknown keys. Text is trimmed, nonempty and single
line. Numbers in parentheses below are maximum string lengths. The normalized
handoff is limited to 1,000,000 UTF-8 bytes.

- Require integer literal `version` 1, `title` (200), `topic` (500), `summary`
  (2000), `facts` (0–500 entries) and `chapters` (1–20 entries).
- A fact has unique `id` matching `^[A-Za-z0-9_-]{1,40}$`, `kind` drawn from
  `fact|estimate|interpretation|disputed|hypothesis|speculation`, `statement`
  (1000), `source` (500) and optional `quote` (1000). Cite supplied evidence
  only. Every fact must be referenced. Sources are plain references. The
  importer fetches nothing and leaves source verification outstanding.
- Each chapter has `title` (200) and 1–100 `scenes`. Each scene has `title` (80),
  `text` (900), `facts` (0–20 known IDs), `transition` from `fade|dip|wipe|lay`
  and `visual`. Each text becomes one ordered script paragraph. Studio sentence
  splitting supplies its narration. Keep it short enough for a single shot.
- A visual has `template` and exactly the fields in the matching row. The
  planner checks claimed figures against that paragraph and its cited statements.

| Template | Fields |
| --- | --- |
| `title` | `title` (80), optional `subtitle` (100) |
| `kinetic` | `lines` of 1–3 objects with `text` (80) |
| `flow` | `heading` (60), `stops` of 2–6 objects with `label` (26) and `icon` from the schema's ICONS enum |
| `bars` | `heading` (60), `unit` (30), `bars` of 2–6 objects with `label` (30), positive numeric `value` up to 10¹⁵ and integer `cue` indexing a spoken sentence in this scene from zero |

### Local review and production

1. In the trusted checkout run `npm run cli -- agents preview-handoff ARTIFACT_UUID`.
   Review the complete script, claims, references and visuals there. Use the
   displayed digest only if you approve this exact import. To decline, leave it
   unimported or request a revised task.
2. Run `npm run cli -- agents import-handoff ARTIFACT_UUID --approve FULL_SHA256`.
   The CLI rechecks task provenance, file integrity and schema. It creates a
   fresh project with draft v1 and stages the scenes in one transaction.
   Identical submissions are rejected by digest even after project deletion.
   The output and the `handoff_imported` entry in `get_task_status` identify the project.
3. Review the new project's Script page. Check references independently and
   handle outstanding warnings before **Approve this script**. This queues
   `scenes.import` for that exact version with local `af_heart` speech at speed 1.
   The job loads scenes only. It skips model planning and footage search.
   Editing creates a new version that needs its own plan. The normal plan
   button can replace scenes and incur charges.
4. Choose **Continue to scenes**, inspect visuals and add any licensed media
   through the studio. Paid clips retain their normal budget and approval steps.
   Choose **Produce video** to queue `production.run` through the existing
   `POST /api/v1/projects/:id/produce` route. Use `get_project_overview` with
   the project UUID for plan and production job status and the latest render ID,
   `get_scene_timeline` for the plan and `get_video_quality_report` for render QC.
   A previous render can remain visible during a new job. Watch the actual file
   locally and check captions, credits, missing sources and disclosures before
   final approval. Publication remains manual.

### Offline verification

Run these commands in the reviewed checkout. The handoff tests use temporary
databases, fake adapters and in-process HTTP requests. They stop at a queued
render and use a fixture record to test render reads.

```sh
npm run typecheck
node --test tests/handoff.test.ts
node --test --test-name-pattern="^MCP code cannot reach" tests/agents-mcp.test.ts
git diff --check
```
