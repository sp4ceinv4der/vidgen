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
| 2 | Production worker in the server | Done; importing script files is not |
| 3 | Scene review | Done |
| 4 | Production monitor | Done |
| 5 | Files and settings | Done |

A theme can be taken to a finished video in the interface (`docs/SCRIPTWRITING.md`). While it is
open, the server runs script, fact-check, planning and production jobs, including unfinished
productions started from the command line. It sends only generated clips confirmed in the
interface; those queued with `generate` still wait for `work`.

The screens follow the approved design's content, not its exact layout. `/files/` serves the
data directory's `projects/` and `library/` folders only.

## Narrator and thumbnail

The narrator voice is picked under Options on the first screen, where a sample can be played. The voice can be
changed on the Scenes page before planning, because scene lengths are
measured with it. To change it afterwards, plan the scenes again.

The Production page makes a 1280x720 thumbnail from a picture or footage frame shown in the
video (or a picture you added yourself with `media add`) and 2 to 5 words. It is saved beside
the video as `thumbnail.jpg`.

Grok voices (marked "paid") also offer a delivery: calm, documentary or dramatic. For the last
two the script writer's model places pause and emphasis tags while scenes are planned; words
are never changed and tags never reach the subtitles. Each spoken line is budgeted before it is
sent and kept in `cache/speech`, so it is paid for once. The price is in `config/pricing.json`.

## Language

The switch in the sidebar changes the interface between English and Ukrainian (kept in the
browser). New text goes through `t()` in `web/src/lib/i18n.ts` with its translation in
`uk.ts`; a test checks that none is missing. Error messages and the quality report come from
the server in English. The script's language is a separate option of each documentary.
