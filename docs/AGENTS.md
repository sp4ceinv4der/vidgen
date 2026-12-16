# Agent orchestration (phases 0–4: protocol, Claude adapter, orchestrator, MCP tools)

Status: protocol, schema, store, Claude CLI adapter, worktrees, artifacts and the orchestrator exist.
Not yet: Codex adapter (the account has no credits), API adapters, the full agents UI (the AI Workspace page has the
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
  (`thread.started`, `turn.failed`). `codex exec resume` exists. A model turn could not be tested: the
  ChatGPT workspace answered "out of credits".
- Both ran with `ANTHROPIC_*`/`OPENAI_*` variables removed; neither had any set. Adapters must keep stripping them.
