# Visual design system

The look is editorial explainer: printed paper and archival photographs, dark maps and data,
one red for the subject, one yellow marker for emphasis. It is our own; do not copy another
publication's branding.

Values live in `src/render/web/design.js` (colour, motion) and `src/render/web/style.css`
(type, layout). Templates use them and the toolkit in `runtime.js`; they do not invent their own.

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

## Layout

Stage 1920x1080. Side margins 120, top 90, footnote 36 from the bottom. The header (kicker and
headline) always sits top left. Shapes of composition, to alternate between scenes:

- **Full frame**: photograph or map with text over a scrim.
- **Column and canvas**: text in the left third, graphic in the rest (maps, comparisons).
- **Print on paper**: framed image on one side, large year and caption on the other.
- **Typography only**: a short sentence, large, for a turn in the story.

## Motion

| What | Rule |
| --- | --- |
| Blocks entering | `enter`: fade with a short rise, 0.7 s, fast start (`ease.out`) |
| Headlines | `words`: rise word by word from a mask, 0.09 s apart |
| Emphasis | marker swipe left to right, 0.55 s, after the words have landed |
| Camera, lines drawing | `ease.inOut`; camera 2.2 s, routes about 2.8 s, zoom interpolated geometrically |
| Figures | `count` over 1.4 s |
| Photographs | one slow push or drift per image, never both directions at once |

- **Motion follows narration.** Elements appear at `at(cue)`, just before their sentence.
- **Something moves, then it holds.** Do not animate for the sake of it; a settled frame is fine.
- **No empty openings.** Each scene shows something meaningful within the first second.
- Exits are left to the scene transition.

Transitions (`transition` on a scene, applied to its start): `fade` (default, same subject),
`dip` through black (jump in time or place), `wipe` (next step of one explanation). Use `fade`
unless the other two mean something. All last 0.6 s.

## Maps

- Orthographic globe (d3-geo): true shapes where the camera looks, and zooming from a continent
  to a canal is one continuous move.
- `50m` coastlines for wide views, `10m` for close-ups. Camera `zoom` 1 shows a hemisphere.
- Routes are waypoints joined by a centripetal Catmull-Rom curve **on the sphere**, so they pass
  through every waypoint without corners or loops. Place waypoints at sea, then check:
  `npm run cli -- routes content/<script>.json`. Declare ports and canals, where touching land
  is expected, in `routeAllowances`.
- The check uses 50m land, so very small islands and narrow straits still need a visual check.
- Tones: `signal` (solid red, the subject), `muted` (dashed white, the alternative), `water`
  (a waterway too narrow for the coastline data).
- Text sits in the left column: a soft fade beside a globe, a solid column over a close-up.
- Routes and ship positions are illustrations. Say so in the `source` line.

## Images

Local files under `content/images/<topic>/` (JPEG or PNG), each recorded with its source and
licence in that folder's `SOURCES.md`, and credited on screen. Only use images whose licence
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
| `counter` | one large number with an icon field showing its scale |
| `section` | cross-section of a waterway: locks against sea level |
| `kinetic` | one to three lines of large type |
| `statement` | headline, one large figure and supporting points |

Parameters are defined in `src/render/templates.ts`.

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
times and output format. Editing any of these renders again. Bump `DESIGN_VERSION` for a
redesign that should be recorded as one.
