# Improvement plan

The application against `docs/DESIGN_SYSTEM.md`, from reading the code on 2026-12-07. Nothing here
has been judged on a finished video from the new pipeline: none has been produced yet.

## Already in place

- 1920x1080 at 30 fps, other sizes selectable; 48 kHz audio normalised to -16 LUFS; SRT file.
- Timing from measured narration; 0.6 s transitions; narration-driven cues.
- Editorial look with paper grain, one accent, readable type; deterministic code-drawn graphics.
- Research with saved sources and checked quotes, claim fact-check, human approval.
- Stock first, then a generated clip with approval, disclosed in the description.
- Footage licences and credits recorded. Figures on planned graphics must appear in the script.
- Render checks: frame count, duration, audio present; failures are reported.

## Built since, not yet run on a real video

- Script prompts: hook, five-part structure, one idea per paragraph, changes of pace.
- Planner: scenes of 4 to 10 s, no template twice running, pattern interrupts.
- One shared style line on every generated clip.
- Quality report with every video; description with chapters, sources, credits and AI disclosure;
  title, thumbnail and pinned comment ideas on request.
- Background music from the media library, mixed under the narration.

The targets are in `config/production.json`.

## Proposed, in order

| # | Change | Why | Size |
| --- | --- | --- | --- |
| 0 | Install FFmpeg and Node 26, run the tests, produce one short documentary | Nothing above can be judged before this | Setup |
| 1 | A final approval step for the finished video, showing the quality report | The pipeline ends in human approval | Small |
| 2 | Voice choice and speed in the app | Now fixed to `af_heart` | Small |
| 3 | Line chart, generic comparison and counter, and choropleth templates | Topics beyond ships and canals | Medium each |

## Next to build: Vox-style pictures (owner's review, 2026-12-15)

The owner's frame-by-frame review of "One Router" found too many word cards, crumpled paper and
pictogram diagrams, and asked for "more Vox style animation" and real pictures with outlines. The
planner now spreads the existing templates better (caps, tallies, real pictures first), but it can
only choose from what exists. To build, in this order, each following "Adding or changing a
template" in `docs/DESIGN_SYSTEM.md`:

| # | Change | Why | Size |
| --- | --- | --- | --- |
| 1 | ~~**Clipping / document template**~~ **Built 2026-12-15** (`clipping`): a sheet on the desk set from the script's own quoted words, the camera moving down it while a yellow highlighter sweeps over marked phrases on their cues; the planner checks that every mark is written in the paragraphs | The staple of Vox explainers | Done |
| 2 | ~~**Photo with outline template**~~ **Built 2026-12-15** (`outline`): a licensed photograph with a marker line round the subject's own edge (found on the picture by the local model, `findPhotoSubject` in `src/media/subject.ts`; a loose loop round "box" without it), a label on a leader line and up to two callouts on cues. The planner names the subject, the picture is found like a place photo (`withFigures`, kind `object`), and a text card stands in only when none is found | "Real pictures with outlines to fill empty scenes" | Done |
| 3 | **Use stills as that template**: when footage search finds no clip but a good still, or nothing at all, look for a licensed still of the named object or place and show it with an outline before falling back to words (`fillScene` in `src/planning/engine.ts`) | 16 scenes of "One Router" were text cards standing in for footage | Small |
| 4 | **Enforce the planner's limits after the answer**: `FILM_LIMITS`, the paper cap and the one-in-five word-card rule are asked for in the prompt only. Check the planned chapter and ask once more, or swap a breaking scene for footage | A model does not always keep to counts | Small |
| 5 | **Quality warnings for repetition by template**: report any template over its `FILM_LIMITS` cap and any two scenes with the same footage or picture | The owner spotted repeats by eye (scenes 48 and 53; 100, 102 and 107) | Small |
| 6 | **More cut-outs** in the cast library (walkers filmed from the side, bystanders, crowds) so stop-motion scenes are played whole by photographs | Figures the cast cannot play are now dropped | Ongoing |

## Optional, later

Burned-in subtitles, thumbnail images, Shorts, end screens, sound effects, pauses before revelations, preset profiles with per-documentary overrides, Sankey,
pie, density, flow, migration and border-change graphics, parallax on photographs, pronunciation
overrides, per-scene source records as one exported table.

## Ideas from the Vox motion-graphics notes (2026-12-14)

From `vox-motion-graphics.skill`, a guide to a paid AI-video pipeline that this project does not
use. Its flat colour fields with halftone, sepia newsprint and paper-texture ideas are now among the
backgrounds (see `docs/DESIGN_SYSTEM.md`, Collage). Still to consider, for the script and planner:

- **One through-line object**: a single physical metaphor that comes back in every chapter and
  escalates (a fuse burning down, a balloon being pumped), paid off at the end.
- **A question hook answered last**: put the question on screen early and hold back the answer.
- **One reveal shot** the video is remembered by, planned on purpose.
- **Something lands every few seconds** (a stamp, a snap, a slam), and only one thing is loud at a
  time; entrances ease out with a slight overshoot.
- **A spotlight**: one cutout lit while the rest of the frame dims.

## Limits worth knowing

- Grok clips are made one at a time from text, so people and places will not stay consistent
  between clips. Prefer scenes without recurring characters.
- Pie charts, parallax and sound design need their own design work, not just a setting.

## Open question

`DESIGN_RULES.md` says videos are typically 8 to 12 minutes; the project brief (`CLAUDE.md`) says
about 25 minutes, twice a week. The app's default is 25 until the owner decides.
