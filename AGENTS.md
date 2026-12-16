# Flibustier

Flibustier is an English-language YouTube documentary channel for curious general viewers.
This repository is its local production studio. Help the owner make accurate, engaging films
with an original editorial identity, grow a returning audience and control time and cost.

## Working with the owner and Claude Code

- Read [CLAUDE.md](CLAUDE.md) first. Keep its rules and both Claude Code and Claude API
  workflows intact. This guide adds channel context and points to the shared documentation.
- Agree on priorities with the owner before changing application code. An agreed task defines
  the scope. Separate findings, proposals and implemented changes. Leave approval of scripts,
  generated assets and finished films to the owner.
- Check the working tree, including untracked files. Preserve work in progress. Trace the
  relevant CLI, studio, services, tests and outputs before proposing a feature. Extend existing
  paths and avoid parallel systems or dependencies without a clear benefit.
- Start with [README.md](README.md), [development notes](docs/DEVELOPMENT_STATE.md) and
  [the improvement plan](docs/IMPROVEMENT_PLAN.md). Dated notes can lag behind the studio.
  Verify the current script version, scene plan, render key and corresponding report for
  episode work. A completed render alone says nothing about approval or publication.
- The brief targets about 25 minutes twice weekly and roughly $100/month. Treat these as
  planning goals. Use the actual studio limits and project settings. Let the evidence and
  story determine length. The older 8–12 minute guidance is in [DESIGN_RULES.md](docs/DESIGN_RULES.md).

## Creative and channel responsibilities

- Follow [the design system](docs/DESIGN_SYSTEM.md) for writing, pacing, art, sound and QC.
  Write conversational English. Start with a concrete, sourced hook in 5–15 seconds, show
  the stakes early, explain the mechanism and pay off the opening question. Cut repetition.
  Check the first 30 seconds against the title and thumbnail.
- Prefer original records and independent corroboration. Keep claims, dates, units, quotes
  and uncertainties traceable. Check quoted words against the retrieved passage, including
  highlighted documents. Identify paraphrases clearly. Recheck edited or retold chapters.
  Inspect source coverage on imported scripts and in the exported description.
- Use measured narration to time visual changes. Give each shot a purpose. Prefer real,
  licensed evidence for people, places and events, and deterministic graphics for data and
  geography. Check legibility, map accuracy, shot variety, continuity and repeated fallback
  cards in the finished sequence. Listen for pronunciation, pauses and the music balance.
- Apply [media rules](docs/MEDIA.md). Route external assets through `src/media/`, retain
  licence, provenance and credit, and verify ownership of uploads. Use approved generated
  art only as illustration. Keep credits and synthetic media disclosures in the description.
- Develop distinct, truthful title and thumbnail pairs. Check one focal point and 2–5 words
  at small size. Use existing packaging, publishing kit and Shorts tools. Review earlier
  episodes for continuity. [Internet Evolving](docs/episodes/playlist-internet-evolving.md)
  is one playlist within the channel. Keep its continuity notes and scope specific to it.
- For growth analysis, distinguish proposed packages from the actual upload. Tie video ID,
  release date, title and thumbnail history to the precise render and timeline. Compare
  similar release windows and traffic sources, separating Shorts from long-form. Consider
  impressions, CTR, watch time and retention together. State sample sizes and uncertainty.
  Use dips to select scenes for review. Test one editorial hypothesis at a time.
- Use authorized exports or read-only access for analytics. Keep account data private.
  Publishing, changing live metadata and incurring new costs require owner authorization.

## Where to work

- `src/app.ts` wires providers and workers for `src/cli.ts` and the local Fastify studio.
  [UI](docs/UI.md) covers the React/Vite client, shared `src/server/contract.ts` types and
  job events. Keep loopback access and use `t()` plus `web/src/lib/uk.ts` for UI strings.
- [Scriptwriting](docs/SCRIPTWRITING.md) covers `src/research/` and `src/scriptwriting/`.
  Preserve version history and approval checks. `scripts/import-script.ts` creates a draft.
  Direct `content/*.json` production takes an already scene-authored script on a separate path.
- `src/planning/` assigns approved sentences, matches assets and prepares scenes. Check
  `model.ts`, `visuals.ts` and `engine.ts` for planner limits, allowed templates and fallbacks.
  Inspect the resulting visuals again after search, editing, dressing and casting.
- [Rendering](docs/RENDERING.md) covers measured TTS, timeline, Chromium frames, FFmpeg
  segments and recovery. Preserve job idempotency, cancellation and incremental rebuilds.
  Reuse verified animations through `src/library/`. Never reuse rejected animations.
- Template changes start in `src/render/templates.ts` and `src/render/web/templates/`.
  Parameterize content, draw deterministically at any frame, mark text with `data-text`
  and update `tests/fixtures.ts` and sample coverage. Check planner support separately.
  Changes to shared code such as `page.ts` or `renderer.ts` invalidate cached animations.
- `src/production/quality.ts`, `publish.ts`, `shorts.ts` and `src/planning/packages.ts`
  cover review and publishing assets. Review the actual export, captions, credits and
  outstanding warnings before recommending release.

## Engineering and spending

- Use Node 24+ (see `.nvmrc`), strict erasable TypeScript, ESM and explicit `.ts` imports.
  Support macOS and Windows. Pass subprocess arguments directly. Use `src/paths.ts` for
  data-relative paths stored with forward slashes. Keep test doubles inside tests.
- Keep video provider specifics in `src/providers/` and `src/app.ts`. Paid video requires
  explicit provider selection. Use existing budget reservations before paid calls. Never
  automatically retry uncertain charges. Reconcile reported costs, including rejected
  takes. Keep verified rates in `config/pricing.json` and targets in `config/production.json`.
- Protect ignored data directories, credentials and caches. Starting the studio can resume
  jobs and opening the application database can run migrations. Use isolated test data
  for experiments. Avoid running a second render worker alongside the studio.
- After code changes run `npm run typecheck` and `npm test`. Real integration tests use
  Kokoro, Chromium and FFmpeg. For Drizzle schema changes run `npm run db:generate`,
  inspect the SQL and test migration on disposable data. Report what was actually verified.
