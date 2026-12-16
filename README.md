# Documentary production platform

For local read-only channel reports, Desktop OAuth setup, CSV imports and retention by scene,
see [Flibustier channel intelligence](docs/YOUTUBE.md).

Local-first production of narrated documentaries. Runs on Windows and macOS
(only Windows has been fully tested).

## Setup

macOS (with [Homebrew](https://brew.sh)):

```sh
brew install node ffmpeg
```

Windows:

```powershell
winget install OpenJS.NodeJS.LTS
winget install Gyan.FFmpeg
```

Then, on either system (Node 24 or newer):

```sh
npm ci
npx playwright install chromium   # headless browser for animations
npm run cli -- setup              # downloads the Kokoro voice model (about 330 MB), once
npm run cli -- doctor             # checks everything
```

Internet access is needed only for these steps. Production itself runs offline and calls no paid API.

## Open the interface

```sh
npm run ui                        # then open http://localhost:4310
```

1. Type a theme: it researches it and drafts a script with the sources behind it.
2. Check facts, edit and approve the script.
3. Plan scenes: it finds stock footage and suggests generated clips where there is none. You
   confirm their cost and approve each clip.
4. Produce the video, and find it under Production and Files.

Keys go in Settings: Claude, and optionally Pixabay, xAI and Tavily. Pexels has paused new keys.
See `docs/SCRIPTWRITING.md`, `docs/MEDIA.md` and `docs/UI.md`.

## Produce a video

```sh
npm run cli -- produce content/suez-canal.json
```

The output paths are printed at the end. A subtitle file (`.srt`) is written beside the video.
The default is 1920x1080 at 30 fps; use `--width`, `--height` and `--fps` for faster previews.

If a run is interrupted, run the same command again. Finished narration, animations and video
chunks are kept. After a hard kill, it can wait up to a minute for the dead process's job lock to
expire.

```sh
npm run cli -- status content/suez-canal.json   # what is done, and what failed
```

Several scenes render at once; set `--concurrency` to change how many. How rendering, chunking,
recovery and the disk and memory safeguards work: `docs/RENDERING.md`.

### Script files

A script (see `content/suez-canal.json`) is JSON:

- `slug` identifies the project; running the same slug updates that project.
- `voice` is a Kokoro voice id and speed.
- `sources` lists where facts came from; `unverified` lists claims still to check.
- `scenes[]` each have `narration` (one string per sentence, 300 characters at most) and
  a `visual`: a template name plus its parameters.
- A `cue` in a visual is the index of the sentence at which that element appears.
- A scene may set `transition` (`fade`, `dip` or `wipe`), applied where it begins.
- Images are local files under `content/images/`, each recorded in a `SOURCES.md` beside them.
- Map routes are waypoints. Check that they stay at sea with
  `npm run cli -- routes content/suez-canal.json`.

The look and the templates are described in `docs/DESIGN_SYSTEM.md`.

Durations are never written in the script. They come from the measured narration audio.

## Animation library

Rendered animations are shared by all projects, in `documentary-data/library/`.

- **Templates** are code: parameters in `src/render/templates.ts`, visuals in
  `src/render/web/templates/`.
- An **instance** is a template with its data, timing and output format.
- An **asset** is the rendered file. It is registered only after the render succeeds and the
  file's resolution and frame count are checked.

Before rendering, the library looks for an asset with the same content hash: template id,
version and source, parameters, cue times, length, resolution and frame rate. It is reused only
if its file still matches the stored size and SHA-256.

Because narration drives timing, **two scenes share an animation only if their cue times and
length also match**. The same chart with different narration is rendered again.

```sh
npm run cli -- templates
npm run cli -- library list [--template bars] [--status needs_review] [--tag chart]
npm run cli -- library show <animationId>      # parameters, file and where it is used
npm run cli -- library review <animationId> approved|rejected|needs_review [--note "..."]
```

New renders start as `needs_review` and can be reused. A `rejected` animation is never reused;
a production that needs it stops with a message until you change the scene or re-review it.

To add a template, follow `docs/DESIGN_SYSTEM.md`.

## Video providers and budget

Footage, library pictures and AI clips (xAI Grok) are described in [docs/MEDIA.md](docs/MEDIA.md).

The providers are a simulated one (`fake`) and xAI (`xai`). `produce` never runs video generation jobs.

```sh
npm run cli -- project create "Pilot" --topic "History of canals" --video-budget 5
npm run cli -- generate <projectId> "A canal at dawn" --duration 5
npm run cli -- work --until-idle
npm run cli -- jobs list
npm run cli -- jobs retry <jobId>    # failed jobs only
npm run cli -- budget
```

To add a provider, implement `VideoGenerationProvider` (`src/providers/types.ts`), register it
in `src/app.ts` and add its prices to `config/pricing.json`. In `generate`, throw
`ProviderError` with `accepted: "no"` only when the provider certainly did not start the work;
anything else is treated as possibly billed and is not retried automatically.

## Configuration

| What | Where |
| --- | --- |
| Data directory (default `./documentary-data`) | `DOCUMENTARY_DATA_DIR` |
| Voice model directory (default `<data>/cache/models`) | `DOCUMENTARY_MODEL_DIR` |
| Kokoro precision (default `fp32`; `q8` is smaller) | `DOCUMENTARY_TTS_DTYPE` |
| FFmpeg binaries, if not on `PATH` | `FFMPEG_PATH`, `FFPROBE_PATH` |
| Scenes rendered at once | `--concurrency` or `DOCUMENTARY_CONCURRENCY` |
| Free disk kept in reserve (default 2 GB) | `DOCUMENTARY_MIN_FREE_GB` |
| Free memory needed for extra parallel work (default 1 GB) | `DOCUMENTARY_MIN_FREE_MEMORY_GB` |
| Model prices | `config/pricing.json` |
| Monthly spending limit (default $100) | `npm run cli -- budget --limit <usd>`, or Settings |
| Script writer (Claude API or Claude Code), model, effort | Settings in the interface |
| Claude API key | `ANTHROPIC_API_KEY`, or Settings (saved in `<data>/secrets.json`) |
| Claude Code program, if not on `PATH` (keep it up to date) | `CLAUDE_PATH` |
| Web search key (optional) and Wikipedia contact | `TAVILY_API_KEY`, or Settings |
| Footage library and video keys | `PEXELS_API_KEY`, `PIXABAY_API_KEY`, `XAI_API_KEY`, or Settings |

## Development

```sh
npm run typecheck
npm test              # includes a real Kokoro + Chromium + FFmpeg run
npm run stress        # synthetic 25-minute production, about an hour (see docs/RENDERING.md)
npm run db:generate   # after editing src/db/schema.ts; review the SQL it writes
```

| Folder | Contents |
| --- | --- |
| `src/production/` | script format, timeline, composition, job orchestration |
| `src/tts/` | speech engine interface and Kokoro |
| `src/render/` | animation templates and the Playwright renderer |
| `src/library/` | shared animation library |
| `src/providers/`, `src/pricing/` | video providers, costs and budgets |
| `src/jobs/`, `src/db/`, `drizzle/` | job queue, schema, migrations |
| `src/research/`, `src/scriptwriting/` | source collection, script writing and fact-checking |
| `src/planning/`, `src/media/` | scene planning, footage and the media library |
| `src/server/`, `web/` | local API and interface |
| `scripts/` | stand-alone tools: import a written script, render template samples |
| `content/` | example scripts and the licensed pictures they use (credits in `SOURCES.md`) |
| `docs/episodes/` | research, scripts and packaging notes for individual episodes |

## Moving to another machine

Git holds the code only. Everything a project produces lives in the data directory
(`documentary-data/`, ignored by git): the database, media library, narration, renders and
`secrets.json` with your keys. On the new machine, follow Setup, then either start fresh or copy
the whole `documentary-data/` folder across while the app is stopped on both machines. Caches
under `documentary-data/cache/` can be left behind; they are rebuilt (the voice and cut-out models
download again on first use).

Current status and limitations are in `docs/DEVELOPMENT_STATE.md`.
Read-only access for an AI assistant (`npm run mcp`, AI Workspace page): `docs/MCP.md`.

## Third-party components

Kokoro-82M model (Apache-2.0), kokoro-js (Apache-2.0), Playwright (Apache-2.0), Natural Earth
map data via world-atlas (public domain data, ISC package), d3-geo and d3-array (ISC), Inter and Source Serif 4 fonts
(OFL-1.1). FFmpeg builds with libx264 are GPL. Kokoro's text-to-phoneme step uses eSpeak NG
compiled in the `phonemizer` package; check its licence terms before redistributing the app.

For background startup, status, restart and shutdown, see [studio services](docs/STUDIO_SERVICES.md).
