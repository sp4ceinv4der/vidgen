# Development state

Last updated: 2026-12-07.

## Milestones

| Step | Scope | State |
| --- | --- | --- |
| 1 | Projects, job queue, provider layer (simulated), pricing, budgets, CLI | Done |
| 2 | Local end-to-end production and shared animation library | Done |
| 2.5 | Visual identity and motion design | Done, **awaiting review** |
| 2.6 | Long-form production readiness | Done, **awaiting review** |
| 2.7 | Media in scenes, xAI Grok provider (`docs/MEDIA.md`) | Done, **awaiting review**; no real xAI call yet |
| 3 | Claude research, outline, script, script approval, scene planning | Built, **not verified end to end** (`docs/SCRIPTWRITING.md`) |
| 4 | First real video provider, HTTP API, dashboard, benchmarking | Provider, API and screens built (`docs/UI.md`); benchmark not started |

Do not start a step without the owner's approval.

## Video review fixes (2026-12-12, "There Is No Cloud")

From a review of one frame per scene of the finished video:

- Maps fill the frame; the headline is a torn note instead of a full-height sheet that slid in with
  the zoom at a speed that changed from map to map. Plans made before `varyMaps` got their looks.
- Camera drift behind cards moves at one pace in every scene (`drift` in `collage.js`).
- Card stills only of what the card says (`dress`); hand-chosen cut-outs are kept (`addCutouts`).
- Archival stills first for scenes dated 15 years back or more (`searchOrder`); a still without a
  year becomes a photo slide, not a cover card; photo slides may omit the year.
- Repeats: look-alike stock is filtered by description and the judge is told what is shown; the
  quality report adds text-card runs, pictures shown twice, same-kind footage and near-identical
  frames of the finished video (`findLookalikes`).
- Passed: typecheck and 125 tests. The changed templates (`collage.js`, `style.css`, `map.js`,
  `photo.js`) mean every animation is drawn again on the next build.

## Editing to production (2026-12-07, Intel Mac, macOS 15.7, Node 22)

Built: script editing, approval, fact-check, scene planning, stock search (Pexels, Pixabay,
Wikimedia Commons), suggested AI clips, and the Scenes, Production, Files and settings screens.

- Passed: `npm run typecheck`, the web build, 20 tests (`planning`, `scripts`, `server`, `llm`),
  a live Commons search and a server start on an empty data directory.
- Added later the same day: story and pacing prompts, a shared clip style, a quality report,
  a video description, publishing ideas and background music. 24 tests pass; the music mix and
  loudness measurement have not run through FFmpeg.
- **Not run: everything that needs FFmpeg**, including `tests/studio.test.ts` (theme to video)
  and the earlier production tests. No screen has been used in a browser.
- Never called for real: Claude API (planning, fact-check, footage judging), xAI, Pexels, Pixabay.
- Dependencies were installed with Node 22; the project requires 24 or newer. Run `npm ci` again
  after upgrading.

## Visual milestone

- Design system: `docs/DESIGN_SYSTEM.md` (`DESIGN_VERSION` 2).
- Ten templates: title, photo, map, timeline, bars, compare, counter, section, kinetic,
  statement. `bars` and `statement` are not used by the current Suez script.
- Maps: d3-geo globe, curved routes through waypoints, `routes` command to find land crossings.
- Per-scene transitions. Public-domain pictures in `content/images/suez/` (see `SOURCES.md`).
- Suez script: 11 scenes; narration sentences unchanged. Added on-screen text includes an 1869
  event on the political timeline.
- Review images: `docs/review/` (`before-after.jpg`: left is Step 2, right is now).

## Verification (Windows 11, 12 logical cores, CPU only)

- `content/suez-canal.json`: 120.07 s, 1920x1080, 30 fps, H.264 + AAC, -16.3 LUFS, full decode
  without errors.
- All 23 sentences start within 42 ms of their planned time.
- Full render of all 11 scenes: 371 to 404 s. Unchanged rerun: 1 s, 11 of 11 reused. Editing one
  template re-rendered only the 3 scenes that use it.
- `npm run typecheck` passes; `npm test`: 61 of 61, including real Kokoro, Chromium and FFmpeg.
- Step 2 also verified resuming after a hard kill and byte-identical narration across clean runs.

## Long-form milestone (same machine, 15.8 GB memory)

- Architecture: `docs/RENDERING.md`. Default concurrency here is 3.
- `npm run stress`: synthetic 130 scenes, 27.9 min, 1080p30, killed once during rendering and
  once during chunk encoding, then resumed. 41 min in total: narration 9, animations 23, chunks
  8, final join 0.7. 0.33 GB video, 1.0 GB working data.
- No finished clip or chunk was redone; 5 repeated scenes were rendered once. Frame count exact,
  worst frame time error under 1 microsecond, full decode clean, speech 39 to 47 ms after planned
  time, 0.2 ms audio drift. Free system memory fell to 0.4 GB.
- The Suez video reproduced without re-rendering any animation; against the earlier single-pass
  output: mean 51.2 dB PSNR, worst frame 40.5 dB.

## Known limitations

- Not fully tested on macOS. CI passed on Windows for the first commit; its macOS job never got
  a runner.
- No templates for line charts, borders changing over time, or pointer annotations on
  photographs.
- Routes, the canal line, and the Ever Given's position and size are illustrations. The canal
  line is hand-placed; the Great Bitter Lake is not drawn as water (not in the coastline data).
- The route check uses 50m coastlines, so small islands and narrow straits need a visual check.
- No sound effects or burned-in subtitles.
- Animations are reused across projects only when cue times and length also match.
- The test script rests on one secondary source; see its `unverified` list.
- "de Lesseps" and "Alois Negrelli" may be mispronounced; there is no pronunciation override.
- Rerunning a script also retries failed jobs left over from its earlier versions.
- `npm audit`: nothing in runtime dependencies; 4 moderate advisories via drizzle-kit (dev only).
- `package.json` overrides `sharp` and `tar` to patched versions of Kokoro's dependencies.

## Before 25-minute videos

- Assembly is chunked and scenes render in parallel: see `docs/RENDERING.md`.
- Old narration, clips and renders are never cleaned up.
- After a hard kill, resuming waits up to 60 s for the dead process's job locks to expire.
- The memory guard only delays new parallel steps, and is off on macOS.
