# Interface

Local web app: Fastify in `src/server/`, React and Vite in `web/`. Run `npm run ui`, then open
http://localhost:4310 (`DOCUMENTARY_PORT` changes the port). For reloading while editing, run
`node src/server/main.ts` and `npm run ui:dev`.

The approved design is in `docs/design/project/` (also a claude.ai design:
https://claude.ai/artifact/UPbSm14LpGp1cPiEoTCwV8).

## Decisions

- Loopback only and no sign-in; requests for other host names are refused.
- API types live in `src/server/contract.ts` (types only, shared with `web/`).
- Live updates: one SSE stream that follows the `job_events` table, so command-line runs show too.
  The browser does not poll.
- Hash routes, plain CSS, no router, state or component libraries.
- Dashboard and Projects are one screen. Stages are Script, Narration, Scenes, Assembly, Video.
- No "regenerate scene": identical input renders identically. A scene changes through the script.
- A control for something the engine cannot do is disabled and says so.

## Milestones

| # | Scope | State |
| --- | --- | --- |
| 1 | Server, live updates, app shell, read-only documentary list | Done |
| 2 | Script import, production worker in the server, workspace | Not started |
| 3 | Scene review | Not started |
| 4 | Production monitor | Not started |
| 5 | Files and settings | Settings done (script writing, budget); Files not started |

Writing a script from a theme and reading it are built (`docs/SCRIPTWRITING.md`). The server runs
script jobs only; videos are still produced from the command line.
