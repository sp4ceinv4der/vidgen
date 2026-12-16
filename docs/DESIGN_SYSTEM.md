# Design and production rules

How a documentary should sound, look and be checked. These are targets; what the application
already does and what is missing is in `docs/IMPROVEMENT_PLAN.md`.

The channel is an editorial documentary explainer, inspired by Vox-style storytelling: intelligent,
engaging and accessible, sophisticated but not complicated, explaining complex subjects simply,
with one identity across topics. The look is a newspaper and magazine collage: torn cuttings, tape,
pins and string, screened photographs, hand-drawn marks, one red for the subject and one yellow
marker for emphasis. It is our own; do not copy another publication's branding.

Audience: curious general viewers of geopolitics, economics, history, technology, science, society
and culture, global events and counterintuitive facts. Tone: intelligent, conversational,
confident, informative, neutral and evidence-based, without sensationalism.

## How to apply these rules

- Preserve working functionality and integrations. Do not rebuild, and add no dependency or
  architecture without a clear gain in video quality.
- Production settings should work for any topic. Prefer configuration to hardcoded creative
  choices.
- Before significant changes, assess what exists and propose a prioritised plan. Separate what is
  required from what is optional.

## Format

| What | Default |
| --- | --- |
| Picture | 16:9, 1920x1080 or more, 30 fps |
| Audio | 48 kHz, consistent loudness, no clipping |
| Subtitles | produced for every video, in step with the narration |
| Narration pace | 140 to 155 words a minute |
| Scene length | about 4 to 10 s; longer when a chart or map needs reading |
| Visual change | about every 3 to 7 s |

Length and resolution are set per documentary, never hardcoded.

## Story and script

Structure: **hook** (a question, contradiction or unexpected fact), **context** (background and why
it matters), **investigation** (mechanisms, events, evidence), **revelation** (the most important
finding), **conclusion** (the answer to the hook, the whole story summed up, one clear takeaway).

- Hook within the first 5 to 15 seconds: the first sentence is the most surprising true thing,
  concrete and short. No generic introduction or outro.
- Keep curiosity with open loops and callbacks. No robotic transitions between chapters.
- A hook every 30 to 60 s: an open question, a surprising number, a turn, a tease of what is
  coming. End each chapter on a question the next answers. Tell it through people and stakes,
  keep technical detail to what the story needs, and explain what stays in one everyday phrase.
  Hooks must stay within the facts: the fact-check rejects dramatic lines the sources do not back.
- Explain with concrete examples, give statistics context, and do not repeat yourself.
- One main idea per scene, written to be spoken aloud.
- A pattern interrupt about every 20 to 40 s; a pause before an important revelation.
- Pictures change with the narration, not for their own sake.
- The same research can be told again with another structure (`src/scriptwriting/retell.ts`). Scene
  planning then reuses the footage, approved clips and recordings the documentary already has.
  One strict matching step, after all chapters are planned and before any search,
  places what really fits and nothing else. Animations are always planned and drawn anew.
- An approved generated clip is kept and offered to every later plan, of any documentary. A rejected
  one is never reused.

## Research and accuracy

- Prefer primary sources, verify major claims with independent ones, and check statistics against
  the original data where possible. Record publication dates.
- Separate fact from interpretation, qualify what is uncertain, never present speculation as fact,
  and check historical context.
- Each factual scene keeps a record: scene id, claim, source title, address, type, publication date
  and verification status. Sources also go into the video's description.
- Check the licence of every outside picture or clip (`docs/MEDIA.md`).
- A generated picture or clip is never presented as real footage or evidence.

## Choosing what is on screen

1. A template drawn by code for anything that has to be exact or readable, or that informs more
   than a picture would: charts, maps, timelines, statistics, borders, labels. Prefer these.
2. Stock or archival footage and photographs for real places, objects and activity. History is
   shown with photographs of its time: a scene dated 15 years back or more searches the archives
   (Wikimedia Commons, Library of Congress, NASA) for a still before stock footage
   (`searchOrder`), and every period a chapter mentions should get at least one. A dated photo is
   toned as a print; a photo of today has no year and keeps its colour.
3. A generated clip only where no good footage exists: atmosphere, illustrative scenes, animated
   photographs, visual metaphors.

Words alone on screen (`kinetic`, `statement`, `unfold`, `paper`, `title`, `ledger`) are the weakest
picture: never two running, and no more than one scene in five of a chapter. Crumpled or folded
paper (`unfold`, `paper`) at most 3 times in a whole film. Thin pictogram diagrams (`sketch`,
`morph`) read as clip art when they come back: keep them for the one system a chapter explains.
Each chapter is planned knowing what the earlier ones used. The planner and final quality
report share `FILM_LIMITS` in `src/production/variety.ts`. Check the final mix again after
casting. A changed background can hide repeated wording in the plan.

Real pictures before drawings: whenever a sentence names something that can be photographed or
filmed, show it (footage, `place`, `portrait`, `brand`, a cut-out `stopmotion`), Vox-style, with
outlines, rings and labels drawn on the photograph. `stopmotion` shows only the story's own
people, passengers and aircraft, never an analogy, and never with drawn puppets: figures the cast
cannot play are left out, and the quality report warns about any that remain. Someone crossing the
frame is played only by footage filmed from the side, so nobody seems to walk backwards.

No repeats. A picture is shown once; one clip may carry on over the next scene from a later point
(`start`), which reads as one shot. Footage is not chosen when its description shares 40% or more
of its words with a clip the video already shows (another close-up of network cables), and the
stock judge is told what is already shown. A still on a card must be of what the card says, matched
by weighted shared words across the whole video (`dress`); none is better than an unrelated one.

Never ask a video model for a chart, map, number or label, and never use a generated map as
geography.

## Generated clips

- A last resort: maps, charts and other drawn graphics come first, then library footage.
- Realistic editorial documentary look: restrained camera, subtle film grain, consistent grading.
- Clips must not look alike: vary subject, distance, setting, light and camera movement. The
  planner and the prompt writer are told which shots already exist, and a repeat is flagged
  before it is paid for.
- One main action per clip, no needless movement, no distortion or objects changing form. Timed to
  the narration.
- Across related clips keep people, clothing, proportions, setting, object positions, light,
  grading and camera direction the same.

## Voice and sound

- Warm, mature, confident, conversational narration in neutral American English by default, with
  moderate variation and clear pronunciation.
- Natural pauses before important statements.
- A subtle documentary soundtrack below the narration, and sound effects only with a purpose.
- Audio profiles per subject (geopolitics, history, economics, science, technology,
  investigation) may be added.

Values live in `src/render/web/design.js` (colour, motion) and `src/render/web/style.css`
(type, layout). Templates use them and the toolkit in `runtime.js`; they do not invent their own.

## Collage

Drawn by `src/render/web/collage.js`, seeded from the scene's parameters. No outside artwork.

- Cards (`kinetic`, `statement`, `outro`) lie on a backdrop: a newspaper page, a dark one, or
  cuttings on a desk. Text that must be read sits on a torn scrap, never on newsprint.
- Backgrounds vary from scene to scene, chosen from the scene's own parameters so a scene always
  looks the same and its neighbours look different (`choose()`; it never shifts the layout).
  The desk under cuttings, chart sheets and `unfold` is one of ten surfaces drawn in code: a dusk
  gradient; flat navy, warm yellow or coral fields with a halftone sweep; aged sepia newsprint; a
  wooden desk, cork board, concrete, a green cutting mat or kraft paper. Full-frame paper is graph
  paper, plain, a dot grid, a ruled notebook page or sepia newsprint (`artifact` and others).
- All paper is crumpled the same way (`creases()`): long, nearly straight creases at three sizes
  that cross and fade out at their ends, broad panels tilting each their own way, and fine
  crinkles, lit from the top left, with a dark line along valleys and a light one on ridges.
- `unfold` is drawn in 3D (three.js) with the same creases: a ball tossed onto the desk that
  slides, bounces and spins, then opens in stages (a looser ball, a sheet with its edges still
  curled, flat) while the creases shrink to the faint folds a smoothed sheet keeps. The back of
  the sheet is blank, the print showing faintly through; it casts real shadows on the desk.
- `clipping` is a flat sheet of generic type (source line, date, headline, paragraphs) on the desk;
  never a real outlet's masthead or layout. A yellow highlighter sweeps over each marked phrase,
  bar by bar along its lines, on the sentence that speaks it, measured from the laid-out text; the
  camera slides down the page to each one. Every mark must be written in the paragraphs.
- `outline` is a licensed photograph with an orange marker line drawn round its subject's real
  edge, a torn label on a leader line (placed on the side the subject is not) and up to two
  callouts on cues. All lines are projected through the moving picture, so they stay on the subject.
- `conduit` shows a branch, splice or bottleneck. Use `cue` for the sentence where the
  mechanism changes. Identify analogies in the source line. The moving dots are illustrative
  and carry no measured rate.
- `units` gives each item one tile. Use a whole-number `total` from 2 to 1,200 and an
  optional `selected` count within it. Name the unit and the source. Keep estimates and
  qualifications visible when relevant.
- `ledger` reveals two to four paired labels and details. Use the board for states and
  schedules or the ruled page for evidence. Link rows to the sentences that support them.
  Label summaries clearly and keep open questions separate from confirmed facts.
- **Cards over footage** (`inset` overlay): any planner template can be laid over a footage scene,
  drawn as it would be alone and scaled to 62% in the middle with a paper rim and shadow, the
  footage showing round it. The model writes its parameters from the scene's narration and facts
  (`addOverlay`, kind `template:<id>`), checked like a planned scene. Picture-bound templates
  (portrait, brand, place, outline) are not offered.
- `paper` moves a sheet on the same 3D desk (`desk3d.js`, shared with `unfold`): `fold`, a letter
  folded in three slides in and opens, keeping its creases; `tear`, a cover page rips along a
  ragged line with white fibres and the halves pull apart; `flip`, a cover page curls over from
  the corner. Each reveals the printed page underneath. One a chapter at most.
- `stopmotion` is the Vox-style cut-out collage in motion. Every piece is paper: a white cut edge,
  a drop shadow, a dot screen and fibres, brass pins at the joints. Poses change 12 times a second
  (`rate: "threes"`: 8), each held frame nudged a pixel or two as if placed by hand, so it reads as
  frame-by-frame animation, not smooth motion. A background photograph is printed in two inks
  (`tone`) with a coarse halftone; without one, a paper street is drawn. Photo cut-outs come from
  the media library (pictures with `cutout: true`); the planner uses drawn puppets only. A `crowd`
  of up to 40 marches or stands in rows behind the actors, one in three with a placard; the
  `square` setting is a civic plaza before a generic domed hall (no real building). Placards carry
  only what the script says people demanded.
  The closest to the reference collage shorts is all photographs: a `crowd` built from library
  cut-outs (`crowd.pictures`, people seen from behind read best), bobbing and pumping out of step
  in three rows at the foot of the frame, placards raised evenly across it at alternating heights,
  and a few named cut-outs in front (a speaker with a megaphone, a face to camera, a car passing).
  Each cut-out is printed `colour`, `mono` or `duotone` (`print`) with a dot screen, grain and a
  white edge; `height` sizes it and `flip` mirrors a photograph that faces against its travel.
  Named actors always draw over a photo crowd, and in one lane what passes goes in front of who
  stands. For real movement, a picture can be a moving cut-out cut from stock footage
  (`motion`; see `docs/MEDIA.md`): it walks or drives with the footage's own steps and turning
  wheels, held at 12 frames a second like the rest, and prints with the same edge and dot screen.
  Put footage walkers in the crowd's front row, where steps show; a crowd that walks `away`
  towards the backdrop suits people filmed from behind. Pictures face right; `flip` one that
  faces left, whichever way it travels. Over a photograph the cast stands on a torn strip laid
  along its foot (`ground`): a `road` with a kerb and dashes, an apron (`tarmac`) with joints and a
  yellow guide line, a polished terminal `floor`, or `none` under open sky; nobody stands on a
  wall or walks on air.
  For air travel: the `airport` setting (a generic terminal, jet bridges, a control tower, the
  apron) and `sky` (cloud tops below, clouds drifting past at two speeds, the near ones in front
  of the planes); a drawn airliner (`kind: "plane"`) and fuel truck (`truck`); and `fly` for
  planes and photo cut-outs, from an `altitude` (0 on the lane, 1 the top of the frame) eased by
  `climb` (a take-off is altitude 0, climb 0.6 or more), pitching along its path, with a dashed
  paper contrail (`trail: false` for none) and a ground shadow only while it is low. A plane that
  `drive`s taxis; one that `stand`s waits at its stand. Photographs of planes already show their
  attitude, so they pitch half as far. A take-off or a flight goes over an empty runway or sky:
  in front of a photographed airliner it reads as two planes colliding (owner's feedback). Clouds are real (`clouds`: cut from photographs of a blue
  sky, see `docs/MEDIA.md`), drawn without a paper edge so their wisps stay soft, and drift at
  their own sizes and speeds, mirrored on the second pass; in the sky or over a photograph with
  `ground: "none"` the near ones pass in front of the planes, while over the ground they keep to
  the sky above the horizon. A real sky photograph keeps its colours with `tone: "natural"`. A
  photo crowd shows each picture once, so give as many people as it should hold: the same face
  twice in one shot gives the collage away. Drawn airliners come in three types (twin-jet, jumbo,
  regional) so a fleet is not one plane repeated. Library cut-outs used in the samples:
  `scripts/render-samples.ts` (`stopmotion-collage`, `stopmotion-traffic`, `stopmotion-footage`,
  `stopmotion-footage-street`, `stopmotion-apron`, `stopmotion-sky-photo`, `stopmotion-terminal`;
  drawn: `stopmotion-sky`, `stopmotion-airport`).
  For a tracking shot past terminal glass use `windowTrack` and a transparent aircraft photograph
  printed as a neutral silhouette. See [local aviation previews](RENDERING.md#local-aviation-previews).
- Charts and timelines sit on a clean sheet over the backdrop.
- Newsprint is set from the documentary's own title, chapter and narration, never invented text.
- A card may carry a photograph cut from footage the video already shows.
  Generated pictures are not used this way. See `src/planning/dress.ts`.
- About every third of those photographs is a cut-out: the subject alone with a yellow edge on a
  coloured disc, made on this computer (`src/media/cutout.ts`, BiRefNet lite, MIT licence). A cut in
  pieces, hazy or sliced by the frame is refused and the photograph shown whole.
- On-screen words tell the story with the sound off, turns included (`CARD_RULES` in
  `src/planning/cards.ts`).
- A video ends on the `outro` card, held in silence, then fades.

## Colour

| Token | Value | Use |
| --- | --- | --- |
| `paper` / `paperDeep` | `#efe8da` / `#ded3bd` | light backgrounds; panels and tracks on them |
| `ink` / `inkSoft` | `#17181c` / `#5d5a53` | text on paper; secondary text |
| `night` / `nightSoft` | `#0f151e` / `#1c2735` | dark backgrounds; inactive elements on them |
| `mist` | `#aab3bf` | secondary text on dark |
| `signal` | `#e4492e` | **the subject of the story**: its route, bar, ship or date |
| `highlight` | `#f5c33b` | marker behind key words; key figures and kickers on dark |
| `ocean` / `oceanLight` | `#1d4b5c` / `#7fa9b0` | water |
| `land` / `landLine` | `#e9dfc6` / `#a89878` | land and borders |
| `muted` | `#8c9199` | whatever the subject is compared with |

Rules: one `signal` element carries a frame. Meaning never depends on colour alone (labels,
position or dashes say the same thing). Light scenes explain; dark scenes show place and scale.
Any one frame reads as 3 to 5 colours. Off-white paper and charcoal backgrounds carry a subtle
printed texture; gradients are used sparingly. Keep a clear hierarchy of information, readable
labels, and the same treatment of titles and statistics everywhere.

## Typography

Two bundled families, no others: **Source Serif 4** (`DocSerif`: headlines, years, notes) and
**Inter** (labels, body, numbers). Both cover every role needed, so no font was added.

| Class | Size | Use |
| --- | --- | --- |
| `.display` | 168 serif 900 | opening and closing titles |
| `.h1` | 82 serif 900 | scene headline, 2 lines at most |
| `.h2` | 52 serif 600 | secondary statement |
| `.number` | 150 Inter 900 | figures (larger in `counter` and `statement`) |
| `.body` | 36 Inter 500 | supporting sentence |
| `.kicker` | 27 Inter caps, tracked | topic above a headline |
| `.label` | 27 Inter caps | names of things in a graphic |
| `.footnote` | 22 | sources and "schematic" notices |

Nothing smaller than 20 px at 1080p. Numbers use tabular figures so counting does not jitter.

Headlines are bold serif and everything functional is bold sans-serif. The sans-serif headline of
`DESIGN_RULES.md` was not adopted, to keep the existing identity.

## Layout

Stage 1920x1080. Side margins 120, top 90, footnote 36 from the bottom. The header (kicker and
headline) always sits top left. Shapes of composition, to alternate between scenes:

- **Full frame**: photograph or map with text over a scrim.
- **Column and canvas**: text in the left third, graphic in the rest (comparisons). Maps fill the
  frame: kicker and headline sit on a torn note taped top left, as large as its text, put down at
  a fixed moment and pace; labels and places keep off the notes. A map after another map within 30 degrees carries on from where that one ended (`from`, set by
  `linkMaps`) instead of replaying the globe opening; labels never cover each other, and a heading
  shrinks to end above what sits below it.
  Map variety: `look` (paper, dusk, blueprint, ink, coral) changes only water and land colours;
  `projection` is a globe or `flat` (coasts, deltas); `opening` is globe, pullback (tight, then
  wide), push (wide, then close) or drift; `marks` are pulse, area (a circle of a stated radius),
  badge (a figure at a place) and measure (a stated distance). Unset looks and openings are
  assigned by `varyMaps`: one look per chapter, a different arrival per map. Islands under about
  300 km² get a halo so atolls stay visible. Natural Earth 10m is coarse for atolls: it shows where
  they are, not their shape.
- **Print on paper**: framed image on one side, large year and caption on the other.
- **Typography only**: a short sentence, large, for a turn in the story.

## Motion

| What | Rule |
| --- | --- |
| Blocks entering | `enter`: fade with a short rise, 0.7 s, fast start (`ease.out`) |
| Headlines | `words`: fade in whole and stay still |
| Cuttings | `drop`: slapped down from the side, then settling into their tilt |
| Hand-drawn marks | drawn stroke first, then jittering a few times a second |
| Whole card | a slow push (`push`) with the backdrop drifting behind |
| Emphasis | marker swipe left to right, 0.55 s, after the words have landed |
| Camera, lines drawing | `ease.inOut`; camera 2.2 s, routes about 2.8 s, zoom interpolated geometrically |
| Figures | `count` over 1.4 s |
| Photographs | one slow push or drift per image, never both directions at once |

- **Motion follows narration.** Elements appear at `at(cue)`, just before their sentence.
- **Nothing stands still.** After entrances the camera keeps creeping and the backdrop drifting, but
  text being read does not travel.
- **No empty openings.** Each scene shows something meaningful within the first second.
- Exits are left to the scene transition.

Transitions (`transition` on a scene, applied to its start): `lay` (the new scene slides up over
the last like a sheet of paper laid on a desk, with a soft shadow, while the old one stays still;
the most common, for a scene that carries straight on from the one before), `fade` (a change of
mood, into and out of footage), `dip` through black (jump in time or place), `wipe` (next step of
one explanation). The owner found plain cuts and fades between cards not smooth enough. All last 0.6 s (keep any transition between 0.3 and 0.7 s).

Also wanted: sequential chart animation, smooth map zooms and pans, kinetic type, 2.5D parallax,
occasional reveals and purposeful changes between formats. Static compositions are good: give the
viewer time to read. Avoid repeating one animation pattern, and rapid flashing.

## Data graphics

- Verified data only; never invent a statistic. Show units and the source.
- Honest scales and axes, consistent colours, data revealed progressively, no decoration.
- Kinds to support: bar, line and (where apt) pie charts; choropleth, density, flow, migration and
  route maps; historical border comparisons; timelines; Sankey diagrams; before and after;
  infographics; a 3D globe.
- Charts and maps are drawn by our templates with d3. MapLibre and GSAP are not used: frames must
  be a pure function of time and render offline.

## Maps

Real boundaries, correct coordinates and names, a suitable projection, borders easy to tell apart,
and historical borders when the story is historical.

- Orthographic globe (d3-geo): true shapes where the camera looks, and zooming from a continent
  to a canal is one continuous move.
- Every map of 3.5 s or more opens on the whole globe, turns to the place, then zooms in.
- Labels stay inside the frame and move out of each other's way.
- `50m` coastlines for wide views, `10m` for close-ups. Camera `zoom` 1 shows a hemisphere.
- Routes are waypoints joined by a centripetal Catmull-Rom curve **on the sphere**, so they pass
  through every waypoint without corners or loops. Place waypoints at sea, then check:
  `npm run cli -- routes content/<script>.json`. Declare ports and canals, where touching land
  is expected, in `routeAllowances`.
- The check uses 50m land, so very small islands and narrow straits still need a visual check.
- Tones: `signal` (solid red, the subject), `muted` (dashed white, the alternative), `water`
  (a waterway too narrow for the coastline data).
- Text sits on torn notes over the map (a stat on its own note at the bottom left); no sheet
  slides in with the zoom.
- Routes and ship positions are illustrations. Say so in the `source` line.
- Printed-chart texture on every map: engraved water lines along the coast (from a zoom of
  about 2), a fine stipple on the land, a grid whose spacing keeps the same size on screen at any
  zoom (inked over pale land), and on close views a scale bar of a round distance, computed from
  the view. Inland close-ups have no rivers or roads in the data: fill them with real places, a
  `measure` and an `area`, and pull back far enough to take in a coast.
- `relief`: NASA's Blue Marble shaded relief (public domain, in the media library) painted in place
  of the flat land and sea, on `map` and `globe`. It is about 10 km a pixel, so on `map` it fades
  out from zoom 5 to 9 and the flat colours take over. Borders and coasts stay as faint lines over
  it. Credit it in the description like any picture.

## Images

Local files under `content/images/<topic>/` (JPEG or PNG), each recorded with its source and
licence in that folder's `SOURCES.md`, and credited in the video's description, not on screen
(owner's choice). Only use images whose licence
allows it. The `photo` template frames them with a focus point (`x`, `y`, 0 to 1) and `zoom`.

## Templates

| Template | Shows |
| --- | --- |
| `title` | opening or closing, optionally over a photograph |
| `photo` | one to four photographs or documents with year and caption |
| `map` | camera moves, countries, seas, routes with ships, places, a figure, a day strip, a blockage |
| `timeline` | events on a scale, optionally a highlighted period |
| `bars` | a few values side by side |
| `compare` | two quantities as rows of icons |
| `line` | a quantity over time, drawn left to right; `log: true` for exponential growth |
| `race` | bar-chart race: ranked bars overtaking each other across steps |
| `cutaway` | a schematic housing lifts from a circuit board and network ports on graph paper |
| `relay` | a conceptual message fans out to two or three devices, with a persistent illustration label |
| `network` | dots and links growing across a globe with continents, with a counting total |
| `globe` | night globe with continents turning to named places, arcs between them; a link that flies sends an airliner along a raised arc, one flight at a time, with the camera following so the globe turns beneath it; neighbouring labels step aside |
| `search` | a generic search box typing a query, ranked results appearing; never a real brand's interface |
| `counter` | one large number with an icon field showing its scale |
| `section` | side views of a canal with locks (chambers fill and drain, gates sink, a counter of locks passed) against one cut at sea level, where the ship sails straight through |
| `kinetic` | one to three lines of large type; `narrows`: seen from above, sand banks close on a channel, container ships queue from both ends behind one turned across it |
| `statement` | headline, one large figure and supporting points |
| `outro` | the closing card with the documentary's title |
| `flow` | a route through two to six pictogram stops; a glowing dot travels it, each stop lighting on its cue |
| `sketch` | a hand-drawn diagram: parts in a row joined by arrows (cold, hot or ink) with dots flowing along them |
| `morph` | a pictogram drawn, then turned into another as the headline changes: a belief corrected |
| `hall` | 3D flight over rows of racks, shipping containers (corrugated, with doors, locking bars and rust) or solar panels, one picked out with a tag |
| `paper` | a sheet on the desk in 3D: a folded letter opens, a cover tears in two, or a page turns over |
| `stopmotion` | cut-out paper animation frame by frame (poses step 12 times a second; travel, flight, clouds and the camera glide at the video's rate): puppets walk, run, wave, point, cheer, shrug or hold a sign; cars, buses, fuel trucks and bicycles pass; airliners fly with a paper contrail, taxi or stand; library photo cut-outs walk, drive, fly, wave, bob, pump or pop in; a crowd of puppets or of photo cut-outs with placards, standing, marching or walking away; cut-outs from footage move with real steps; over a drawn street, a civic square, an airport or open sky, or a photograph printed as a duotone standing on a road, an apron or a terminal floor |

`flow`, `sketch` and `morph` draw from the pictograms in `src/render/web/icons.js` (named in
`ICONS` in `templates.ts`). These four use animation libraries loaded only for them (see
`src/render/page.ts`): GSAP under its standard no-charge licence, Rough.js and three.js under MIT.
Their timelines are paused and set to each frame's time, Rough.js shapes have fixed seeds, and the
3D scene is a function of time, so every frame can still be drawn on its own. `hall` is the
slowest to draw (about 0.2 s a frame at 1280x720 on CPU): at most one a chapter.

Parameters are defined in `src/render/templates.ts`.

## Accessibility

Sufficient contrast, large enough type including chart labels, no flashing or needless complexity,
and nothing important carried by colour alone.

## Quality control

Report errors and warnings; never produce a defective video silently. Check:

- technical: missing scenes, wrong size or frame rate, failed renders, broken files, clipped or
  missing audio, subtitle timing;
- visual: inconsistent people or grading, wrong map labels, unreadable charts, text overflow,
  artefacts, wrong transitions, too much motion;
- editorial: unsupported claims, missing sources, repetition, weak transitions, poor pacing,
  misleading graphics, narration out of step.

The report also looks at the finished video: a frame from every footage scene is compared with the
others, and nearly identical ones are listed. It lists three text cards running, a picture shown in
two scenes or on two cards, and footage of the same kind of shot by its description. Camera drift
on drawn scenes moves at the same pace in every scene, whatever its length.

## Publishing

- Title: curious but clear and not misleading.
- Thumbnail: one dominant element, strong contrast, 2 to 5 words, readable small, one identity.
- Description: summary, chapters, sources, links, and disclosure of AI-generated content.
- Also: subtitles (SRT), chapters, end screen, pinned comment suggestion, Shorts from the video.

## Settings

Production choices should be grouped into profiles (channel, format, story, look, visualisation,
generated clips, voice, audio, research, editing, accessibility, publishing, quality control),
with per-documentary overrides and reusable presets such as Vox editorial, historical,
geopolitical, science, technology and economic.

## Adding or changing a template

1. Define its parameters in `TEMPLATES` in `src/render/templates.ts`. All content is a
   parameter; nothing about one documentary goes in the code.
2. Write `src/render/web/templates/<id>.js` with the toolkit. Draw as a function of time only:
   no clocks, timers, CSS animations or unseeded randomness.
3. Put `data-text` on text elements so the layout test can find overlaps.
4. Add an example to `tests/fixtures.ts` and run `npm test`.

## Cache versions

An animation's content hash covers `DESIGN_VERSION`, the template's `version` and source,
`design.js`, `runtime.js`, `style.css`, fonts, the images shown, map data, parameters, cue
times and output format. Editing any of these (or `collage.js`) renders again. Bump `DESIGN_VERSION` for a
redesign that should be recorded as one.
