# Scriptwriting

Theme to approved script: research, outline, script, fact-check, visual search, human approval,
scene planning, production.

## Decisions

- Two writers: the Claude API (default, billed) and the locally installed Claude Code (the
  owner's subscription). The owner chose both.
- Script files under `content/` still render without approval. Generated scripts must be
  approved, and production accepts only the approved version.
- Providers implement `LlmProvider` (`src/providers/llm/types.ts`): prompt in, schema-checked
  answer and token usage out. Prompts and rules stay outside providers.
- All calls go through `callModel` (`src/services/llm.ts`): budget held first, tokens and cost
  recorded in `ai_calls`. A call that may have been billed becomes `needs_review`, keeps its
  money held and is not retried. The SDK's own retries are off.
- Sources are only pages actually retrieved; quotes are checked against the saved text.
- Current Claude models reject temperature, so effort is the setting.

- Scripts are written with Claude Sonnet 5.5 at medium effort (owner's choice, the default).

## How a script is written

`src/scriptwriting/engine.ts`, one `script.generate` job that saves after every stage, so a
stopped or retried run continues where it was. The interface's own worker runs it.

1. The writer plans up to 12 search queries.
2. `src/research/` runs them on every ready search provider: Wikipedia, OpenAlex (academic
   abstracts) and Tavily (web and news, needs a key). At most 30 sources, duplicates removed,
   the retrieved text saved in `research_sources`.
3. The writer outlines chapters and lists their facts, each with a source and a copied quote.
   A fact whose quote is not in that source is discarded.
4. One call per chapter writes narration and names the facts each paragraph states.
5. The result is saved as the next `script_versions` row. Versions are never overwritten.

Tables: `script_runs` (request and finished stages), `research_sources`, `script_versions`,
`script_chapters`. Routes: `src/server/script-routes.ts`. Screen: `web/src/pages/Script.tsx`.

## Steps

| # | Scope | State |
| --- | --- | --- |
| 1 | Providers, settings, keys, cost tracking | Done |
| 2 | Research, outline, script with versions | Done |
| 3 | Editing and approval in the app | Done (no model-assisted revision) |
| 4 | Claim-level fact-checking | Done |
| 5 | Footage search and licence records | Done |
| 6 | Scene planning, production from the approved version | Done |

## Editing, fact-check, approval

- Saving an edit adds a version. Only the latest version can be edited, approved or produced.
- The fact check makes one call per chapter: narration against the passages around each fact's
  quote. It reports unsupported, overstated, contradicted and weakly sourced sentences. A result
  is kept for a chapter exactly as it read, so only edited chapters are checked again.
- Approving with unchecked chapters or open claims needs a confirmation. They are listed under
  `unverified` in the production script and render report.

## Scene planning

`src/planning/`, one `scenes.plan` job that saves after every chapter and every scene.

1. Approved paragraphs are split into sentences by code. The planner only groups them, so it
   cannot rewrite the narration.
2. It chooses footage or a template (`title`, `map`, `timeline`, `bars`, `statement`,
   `kinetic`) for each scene. Parameters that do not fit, or show a figure that is not in the
   chapter or its facts, become a text card. Sea routes that cross land are dropped.
3. Footage scenes are narrated first, so their length is measured, then searched for
   (`docs/MEDIA.md`).
4. "Produce video" builds the same script format as `content/*.json`.

## Verified

2026-12-07, live research and Claude Code (Sonnet 5.5, medium effort): a 3-chapter script of
507 words from 30 sources in 96 seconds. 42,604 tokens in, 12,045 out. No facts discarded.

## Known gaps

- **Claude Code 2.1.238 cuts off Sonnet 5.5 responses and retries up to 10 times**, so the same
  run took 14 minutes. 2.1.337 does not. Run `claude update`, or point `CLAUDE_PATH` at a newer
  one.
- The fact check is a model's judgement over short passages. It can miss errors, and it does not
  weigh sources against each other.
- Planning, fact-checking and footage judging have not run against a real model yet.
- An edited paragraph keeps its fact ids by wording or position, so check them after reordering.
- Source categories come from the web address. Preprint archives count as academic, and
  independence between sources is not judged.
- Without a Tavily key there is no general web or news search. Tavily has not been run live.
- Research quotes and abstracts are English; Wikipedia is searched in English only.
- No real Claude API call has been made yet (tests use a stand-in client).
- The cost shown before writing is an upper limit from output limits, not a forecast.
- Cost after a server-side fallback is priced at the answering model only.
- The planner does not use `compare`, `counter` or `section`: they draw ships and canals only.
