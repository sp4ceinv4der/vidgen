# Development state

Last updated: 2026-12-13.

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

## Shorts step (2026-12-13)

- After the final video, production queues `video.shorts` (`src/production/shorts.ts`): up to
  `shorts.count` vertical 1080x1920 clips of 15 to 45 s (`config/production.json`). Moments are
  chosen by rules (cold open, figures, scene starts; never a sentence that leans on the one
  before or points elsewhere in the video), so the step makes no paid call. A failed Short does
  not fail the production.
- Look (`SHORTS_VERSION` 4): a hook in large type from the first frame; the 16:9 picture over a
  blurred copy of itself; captions of 2 to 4 words, figures in yellow, timed by syllables within
  each measured sentence and snapped to silences measured in the narration; no frozen ending, a
  "Full documentary on the channel" label over the last 3 s so the Short loops.
- A Short may join several parts of the video (jump cuts, tiny audio fades at the joins).
- Each Short has a description: title, the credits of its scenes, the synthetic-voice and
  generated-picture disclosure, #Shorts and the video's hashtags (from publishing ideas or the plan).
- `documentary shorts <project> [--at 2:44,5:56-6:21] [--plan file.json]` makes them for an
  existing video without rendering again. A plan names each Short's parts, hook, title and
  hashtags; the plans used are in each project's `reports/shorts-plan.json`.
- FFmpeg rebuilds its filters where segments differ in chroma position, which dropped the
  overlays; `-reinit_filter 0` prevents that.
- The end label does not name the video, because the title it was published under is not
  recorded anywhere.
- Passed: typecheck and the full suite (14 tests in `tests/shorts.test.ts`).

## Paper, backgrounds and a 3D unfold (2026-12-14)

From feedback asking for more varied backgrounds, more realistic crumpled paper and a better
uncrumpling animation. `collage.js` has a new crease field (`creases()`) used by all paper; ten
desk surfaces and five paper kinds chosen per scene (`surface()`, `paper()`, `choose()`); `unfold`
is redrawn in 3D with three.js (`page.ts` now loads three.js for it). `DESIGN_VERSION` is 4 and
`unfold` version 2. Changing `collage.js` and `page.ts` means every cached animation is drawn again
on the next rebuild. Ideas taken from `vox-motion-graphics.skill` are in `docs/IMPROVEMENT_PLAN.md`.

## Stop-motion cut-outs (2026-12-14)

From feedback that "paper motion" meant cut-out figures moving frame by frame, as in Vox-style
collage shorts: new `stopmotion` template (`src/render/web/templates/stopmotion.js`, canvas only).
Paper puppets with pinned joints walk, run, wave, point, cheer, shrug or hold a placard; cars, buses
and bicycles pass (wheels turn, exhaust puffs); library photo cut-outs walk, drive, wave or pop in.
Over a drawn street or a library photograph as a duotone halftone print. Offered to the planner
with `paper`; the planner may not use photo cut-outs. The `paper` fold no longer opens past flat:
the overshoot pushed panel ends through the desk, so they vanished for a frame. Samples:
`documentary-data/samples/toolkit-changes-2.mp4`. Then crowds (`crowd`: up to 40 marching or
standing, with placards), a `megaphone` action and a `square` setting; sample
`documentary-data/samples/toolkit-protest.mp4`.

The drawn puppets were judged too crude next to the reference collage short, so crowds and traffic
can now be built from library photo cut-outs: `crowd.pictures` and `crowd.print`, `placard` actors
(raised on sticks, evenly spaced at alternating heights), picture `print` (colour, mono, duotone),
`height`, `flip`, and `bob` / `pump` actions. Seventeen Pixabay cut-outs were added to the library
(protesters mostly seen from behind, a megaphone, raised fists, a bus, a Beetle, a Jaguar, a
Thunderbird) plus a public-building photograph as a backdrop. The planner still strips photo
cut-outs from `stopmotion` (it cannot yet pick library cut-outs by subject). Samples
`stopmotion-collage` and `stopmotion-traffic`, reel `documentary-data/samples/toolkit-collage.mp4`.
The reference itself was made with an AI video model; matching it more closely would need a named
paid video provider.

Asked to try without AI video first: moving cut-outs from stock footage (`src/media/motion.ts`,
`media motion` in the CLI). Each frame at 12 fps is cut with the local BiRefNet model (fixed
1024 px input: about 14 s a frame on this Intel Mac, so about 8 minutes for 3.5 s of footage),
the subject is held still and at one size in its cell, the longest stretch with all of it in the
picture is kept and ended where it loops best, and the frames are packed into a sprite sheet in
the library with the source's licence; its description records the layout (`readMotion`).
`stopmotion` (version 2) plays a sheet with `motion`, for actors and crowd pictures, and gained
a crowd that walks `away` towards the backdrop. Mono and duotone prints now stretch each
picture's tones, so backlit figures keep their folds. In the library: a hiker and a 3D-animated
man walking away, a black SUV filmed alongside (wheels turning), and a man holding a "We need a
change" sign (cut cleanly, but the light flashes and the slogan is fixed, so unused). A cut of
two cyclists took a chair in a doorway instead and was deleted. Samples `stopmotion-footage`,
`stopmotion-footage-street`; reel `documentary-data/samples/toolkit-footage.mp4`.

Then the planner's cut-out scenes are played by cut-outs: table `cast_members` (migration 0007),
`src/media/cast.ts`, `media cast` in the CLI, and `castScenes` in `plannedScript`. The planner still
proposes drawn figures and never names a file; a scene is recast whole or not at all. Fifteen
library cut-outs cast after a look (cars, a bus, a speaker, people cheering and standing, seen from
the front and from behind). From feedback that a walker visibly repeated while crossing the road
(a 16-frame loop), footage is now cut eight seconds at a time (96 frames). The Pexels key is
refused (401), so only Pixabay was searched.

From "the dude walks on air": over a photograph the cast now stands on a torn paper strip along
its foot, and the lanes sit on it. For the FAA ground-stop episode ("paper photo cut planes
flying"), `stopmotion` version 3 adds `ground` (road, tarmac, floor, none), the `airport` and `sky`
settings, a drawn airliner and fuel truck, and `fly` with `altitude`, `climb` and a paper contrail;
cast roles `plane` and `truck` (no migration: the column's enum is only checked in TypeScript).
Cast from Pixabay after a look: three airliners side on (LOT taking off, a BA 747 climbing, a
Southwest 737), two fuel trucks, three tugs and a man holding a suitcase; backdrops of an apron
(and one at dusk), an empty terminal, a busy one, a departures board and a corridor are in the
library uncut. Refused by the cutter: planes touching the photo's edge; a jumbo against blue sky
kept its sky and was deleted. No clean footage of a single traveller pulling a suitcase was found
(the clips are crowds under a panning camera, or look generated), so travellers are photographs.
Samples `stopmotion-sky`, `stopmotion-airport`, `stopmotion-apron`, `stopmotion-sky-photo`,
`stopmotion-terminal`.

From feedback that the same people arrived twice in one scene and the paper clouds were weak: a
photo crowd now shows each picture once (the cast passes up to 12, and the away crowd interleaves
without repeats); drawn airliners come in three types; clouds are real, cut by colour
(`src/media/clouds.ts`, `media cloud`, since the cut-out model refuses them) from Pixabay
photographs (four used; a beige one read as smoke), drift unedged, and stay above the horizon
over the ground; `tone: "natural"` prints a real sky in its own colours (a cloud deck seen from a
cruising airliner). Reel `documentary-data/samples/toolkit-airport.mp4`.
More cast after a look: walkers cut from footage, a man in a hood walking away and two women
walking towards the camera (a couple walking away was deleted: the cut jumped between the two
each frame); four travellers seen from behind (one pulling a suitcase) for gate crowds. Short
sample for the FAA episode: `documentary-data/samples/sample-faa.mp4`.

## Paper motion, relief maps and richer diagrams (2026-12-14)

From feedback that the Data Center Alley map was empty, the lock diagram and the bottleneck motif
were weak, and asking for paper motion, textured containers and realistic relief on globes:

- New `paper` template (`fold`, `tear`, `flip`), sharing a 3D desk with `unfold` in
  `src/render/web/desk3d.js` (loaded through `desk: true` in `page.ts`).
- `section` (version 3) is drawn on a canvas: terrain, a summit lake, lock chambers that fill and
  drain while drop gates open and close, a counter of locks passed, a dashed sea-level line
  (optional `seaLabel`), and below it a level canal whose ship sails straight through, sooner.
- `kinetic` `narrows` is seen from above: sand banks with foam, ripples, container ships queuing
  from both ends, the blocker turning across the channel with a warning pulse.
- `hall` containers have corrugated sides, door ends, roofs, rust and grime, with normal maps.
- `map` (version 3): optional `relief` picture, coastal water lines, land stipple, a zoom-aware grid
  and a scale bar. `globe` (version 2): optional `relief`, with a night side. The relief picture is
  `media/2259add1…` in the library (NASA Blue Marble, public domain, from Wikimedia Commons).
- `runtime.js` keeps decoded pictures in `scene.decoded` for templates that read pixels.
- Close maps with the 10m coastline draw in about 2 s a frame because of the water lines.
- `node scripts/render-samples.ts --reel=<name> <segment ...>` renders just those segments and
  joins them into `documentary-data/samples/<name>.mp4`; `toolkit-changes.mp4` shows this round.

## Toolkit showreel (2026-12-14)

`node scripts/render-samples.ts` renders one reel of the whole animation toolkit to
`documentary-data/samples/toolkit-showreel.mp4`: every template, each map look and camera opening,
every portrait mood, artifact colour, overlay and brand card, on licensed library pictures and
footage, each with its name tagged in the corner. Parts are kept in
`documentary-data/cache/toolkit-reel/`, so a run resumes; name parts to redraw them. It warns
when a template has no segment. The old per-template sample clips were deleted.

## New animation templates (2026-12-13)

From feedback asking for more varied animation: `flow`, `sketch`, `morph` and `hall` (see
`docs/DESIGN_SYSTEM.md`), offered to the planner with guidance on when each fits, and a shared set
of 27 pictograms. New dependencies: `gsap`, `roughjs`, `three`. Samples: see the toolkit
showreel below. Not yet used in
a planned documentary. Loading the libraries changed `page.ts`, so every cached animation is drawn
again the next time a video is rebuilt.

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
