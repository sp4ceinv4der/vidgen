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
