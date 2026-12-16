# Development state

Last updated: 2026-12-16.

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

## Read-only MCP server and AI Workspace (2026-12-16)

`npm run mcp` serves 14 read-only tools on `127.0.0.1:8787/mcp` (official TypeScript SDK,
Streamable HTTP, stateless) from `src/mcp/`, over the same SQLite database, saved YouTube reports
and repository files. No new paid API. The AI Workspace page switches the server and each tool,
shows the connection and commands, copies context exports and lists the tool-call log (table
`mcp_calls`, migration 0009). Tested with the SDK client in `tests/mcp.test.ts`; not yet connected
through the tunnel in ChatGPT (the demo server still holds the tunnel until it is stopped).
Setup, limits and data gaps: `docs/MCP.md`.

## Animations over footage where they fit (2026-12-15)

From the owner's ask to add animations to stock and AI footage "where they really fit":
`suggestOverlays` (`src/planning/overlays.ts`) reads every footage scene with its narration and
neighbours in one call to the planning writer, picks at most one in three (never adjacent, never
where a neighbouring card already shows the same name or figure, never on mood shots or jokes),
and makes each pick through `addOverlay`, so subject finding, figure checks and logo licences are
unchanged. A mark needs one object found in the footage and a logo a licensed picture; otherwise
it falls back to a label. Scenes with an animation keep it. `documentary overlays <project>` and
"Animate over footage" on the Scenes screen. Free. Not covered by a test (no fake-model harness
for `addOverlay` yet). First use, "One Router": 6 of 36 footage scenes; three texts tightened by
hand (a caption cut with "…", a figure that dropped "about", repeated wording).

## Planes on the ground stay level (2026-12-15)

Cut-outs of planes photographed in the air (flying, taking off, climbing, from the description:
`isAirborne` in `src/media/cast.ts`) no longer play planes that taxi or stand: they tilted on the
tarmac. Flights prefer them. The BA 747 cut-out's description now says it is climbing. Test in
`tests/cast.test.ts`. Three photos the owner had from ChatGPT had no traceable source or licence
(one looks like agency news photography), so licensed pictures of the same subjects were used:
a public-domain U.S. Air Force controller at a radar scope (`place`, scene c2-s1 of "One
Router") and a Pixabay apron in the rain as the backdrop of the gates cut-out scene (c5-s3).
No licensed photo of jets queued for take-off was found (Pexels refused, Commons search busy).

## Smoother cut-outs and flights over the globe (2026-12-14)

From the owner's ask for a smoother, catchier video during "One Router" production:
- `stopmotion` version 4: poses, the hand-placed jitter and footage frames still step 12 times a
  second, but where things are (travel, flight paths, contrails, exhaust, drifting clouds and the
  slow camera push, now eased) follows the video's own time, so planes and cars glide instead of
  juddering across the frame. Every cached stop-motion scene is drawn again.
- `globe` version 3: a link with `fly` sends an airliner (drawn from above, with a ground shadow)
  along a raised arc that lifts with distance, leaving a dashed trail; flights go one at a time,
  each taking off as its destination is named or when the one before has landed, and the camera
  follows the plane so the globe turns beneath it. `spin` adds a slow drift. Labels that would
  overlap step down. The planner is told about flights. Sample `globe-flight`
  (`documentary-data/samples/globe-flight.mp4`); airport reel again in `sample-faa-smooth.mp4`.
- xAI reported $0.03 a second for `grok-imagine-video-1.5-lite` clips (eight on 2026-12-14),
  against $0.02 in `config/pricing.json`: the price needs checking at the source before it is
  changed, and until then estimates and reservations are a third too low.
- Pexels answered 401 to every search during that planning: its key needs renewing.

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

## Owner's frame-by-frame review: variety, transitions, walking (2026-12-15)

- **Walking backwards fixed.** Someone crossing the frame is cast only from footage filmed from the
  side (`src/planning/cast.ts`); with none left, a bystander stands where the walk would end.
  Marching crowd cut-outs face where the crowd goes and keep the way their picture faces (they were
  mirrored at random in `stopmotion.js`).
- **No drawn puppets among photographs.** When a scene cannot be cast whole, the figures the cast
  cannot play leave it. The quality report warns about any drawn figure that remains.
- **"lay" transition** (`src/production/compose.ts`): the next scene slides up over the last like a
  sheet laid on a desk, with a soft shadow, while the old one stays still. The planner is told to
  make it the most common transition.
- **Planner variety** (`src/planning/model.ts`, `engine.ts`): each chapter is told what earlier
  chapters used, what is still unused and what is used up. Word cards (kinetic, statement, unfold,
  paper, title) at most one scene in five; crumpled/folded paper at most 3 per film; film-wide caps
  for morph, counter, stopmotion, sketch, flow, statement, kinetic, hall, globe (`FILM_LIMITS`);
  real pictures before diagrams; stop-motion only for the story's real people and aircraft.
- A scene given a picture by hand is no longer reported as a text card standing in for footage.
- **Built since (2026-12-15)**: `clipping` (a document with a highlighter sweeping over key lines,
  camera moving down it) and `outline` (a photograph with a marker outline round the subject's real
  edge, a label and callouts). Both are plannable (`FILM_LIMITS`: 5 and 10) and render in
  `scripts/render-samples.ts`. Still to do (`docs/IMPROVEMENT_PLAN.md`, "Next to build", items 3 to
  5): stills shown as `outline` instead of word cards when footage is missing; the planner's limits
  enforced after the answer, not only asked for; quality warnings for templates over their caps.

### Where "One Router" stands (project `6b83d6b6-bc15-4105-ad44-5421323aa086`)

1. The video rendered on 2026-12-15 (21:45, plan `40234801…`) was **not approved**: the owner's
   review above.
2. Script **v6** ("The Team on the Bus: How One Friday Left America Stranded", 2,495 words, about
   17 minutes) is a draft retold with the owner's notes (fewer technical details, a hook every 30
   to 60 s, people and stakes). Its fact-check found 25 problems, one contradicted ("the sky was
   open"), several overstated or invented hook lines, and two claims resting only on the
   self-published Crucibel Journal paper. Next: one correction pass that hedges or cuts those,
   ideally longer (towards 25 minutes), then the **owner approves** it in the studio.
3. Then, preferably after the templates above are built: plan scenes again, run `overlays`,
   produce (narration is re-recorded with `grok:leo`, about $0.30), and check one frame per scene
   before asking for final approval.
4. Owner questions still open: where the two "own" uploaded pictures (technician at an avionics
   bay, server rack product shot; used in c3-s8, c3-s12, c7-s4) came from. If from ChatGPT or the
   web they are unlicensed and must go (see `docs/MEDIA.md`). Also: six cutout-art pictures await
   keep or discard; the xAI clip price in `config/pricing.json` ($0.02/s) differs from what was
   charged ($0.03/s) and needs checking at the source; the Pexels key returns 401.
5. Running a worker while the studio server also renders overloads the machine (a page screenshot
   timed out 3 times); run one at a time.
