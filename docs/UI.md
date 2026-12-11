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

On the Production page, "Write publishing kit" makes one model call for titles, the opening of the
description, hashtags, tags and a pinned comment. Chapters, sources, credits and the AI
disclosure in that description come from the produced video, not the model.

"Suggest three thumbnails" draws 1280x720 thumbnails locally from the frames with the most
contrast and colour; it cannot tell what they show. Each can be redrawn with another picture of
the video (or one added with `media add`), 2 to 5 words, and a layout: big words, a huge number,
or a circle and arrow placed by clicking. A suggested number must be one the narration states.
They are saved beside the video as `thumbnail.jpg`, `thumbnail-2.jpg` and `thumbnail-3.jpg`.

Grok voices (marked "paid") also offer a delivery: calm, documentary or dramatic. For the last
two the script writer's model places pause and emphasis tags while scenes are planned; words
are never changed and tags never reach the subtitles. Each spoken line is budgeted before it is
sent and kept in `cache/speech`, so it is paid for once. The price is in `config/pricing.json`.

## Editor (tab 4 of a documentary)

Scene by scene, over the video that is being or was made (the script of the latest production).

- A scene appears in the horizontal timeline when its narration exists and turns ready when its
  animation is drawn; click it to watch it with its narration. "Play all" runs on from there.
- Changes are made with the Scenes tools under the player (animation parameters, other footage,
  AI clips) and change the plan. The editor compares the plan with the video and marks the scenes
  that differ (credits, labels and whether a photograph is cut out do not count).
- "Draw changed scenes" renders only those scenes' animations (`POST /projects/:id/editor/render`).
  It queues scene render jobs and nothing else: no chunk, no video file, no narration. The
  change can be watched beside the version in the video.
- "Make the video file again" (`/editor/rebuild`) runs a normal production, which reuses every
  animation, narration and chunk that did not change. Only the changed scenes' chunks and the
  next ones are encoded, then the chunks are joined and the sound encoded once for the whole video.
- Narration is shown but cannot be edited here: a changed narration would no longer be the
  script that was approved and fact-checked.
- Scenes are locked while the video file is being produced.
- The first request after the server starts takes a few seconds (every clip file is checked);
  later ones take about a tenth of a second.

## Language

The switch in the sidebar changes the interface between English and Ukrainian (kept in the
browser). New text goes through `t()` in `web/src/lib/i18n.ts` with its translation in
`uk.ts`; a test checks that none is missing. Error messages and the quality report come from
the server in English. The script's language is a separate option of each documentary.
