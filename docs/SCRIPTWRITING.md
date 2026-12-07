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
| 3 | Editing, revision, approval in the app | Next |
| 4 | Claim-level fact-checking | Not started |
| 5 | Visual asset search and licence records | Not started (outside the current scope) |
| 6 | Scene planning, production from the approved version | Not started |

## Verified

2026-12-07, live research and Claude Code (Sonnet 5.5, medium effort): a 3-chapter script of
507 words from 30 sources in 96 seconds. 42,604 tokens in, 12,045 out. No facts discarded.

## Known gaps

- **Claude Code 2.1.238 cuts off Sonnet 5.5 responses and retries up to 10 times**, so the same
  run took 14 minutes. 2.1.337 does not. Run `claude update`, or point `CLAUDE_PATH` at a newer
  one.
- A matching quote only shows the words are in the source, not that they support the statement,
  and narration is not compared with its facts. Step 4 does this.
- Source categories come from the web address. Preprint archives count as academic, and
  independence between sources is not judged.
- Without a Tavily key there is no general web or news search. Tavily has not been run live.
- Research quotes and abstracts are English; Wikipedia is searched in English only.
- No real Claude API call has been made yet (tests use a stand-in client).
- The cost shown before writing is an upper limit from output limits, not a forecast.
- Cost after a server-side fallback is priced at the answering model only.
- Templates show still images only; stock video needs a new template.
