# Documentary production platform

Local-first pipeline for faceless, Vox-style YouTube documentaries: about 25 minutes each,
2 per week, about $100/month in total. Pipeline: topic, research, outline, script, human script
approval, scene planning, assets, local Kokoro TTS, timeline, render, FFmpeg composition,
QC, human final approval. Every stage runs independently and resumes after interruption.

## Rules

- Must run on macOS and Windows: no shell strings, no hardcoded separators; paths in the
  database are data-directory-relative with `/`.
- No code outside `src/providers/` and `src/app.ts` may depend on a specific video provider.
- Prices live in `config/pricing.json`; never fabricate real provider prices.
- Reserve budget before any paid call; never auto-retry a call that may have been billed.
- Build timelines from measured narration audio, not word counts.
- Use AI video only where a map, chart, animation, stock or archival visual would be worse.
- Research must not invent sources.
- Animation templates take all content as parameters. Reuse goes through `src/library/`;
  only verified, successful renders are registered, and rejected ones are never reused.
- No stand-in speech or rendering outside `tests/`.
- Creative and visual work (script, pictures, motion, sound, quality checks) follows
  `docs/DESIGN_SYSTEM.md`; gaps and priorities are in `docs/IMPROVEMENT_PLAN.md`.
- Outside pictures and footage enter only through `src/media/` with a known licence; generated
  ones need approval. They carry no on-screen label (owner's choice); the video description
  must disclose them. See `docs/MEDIA.md`.
- Paid video providers are used only when named, never chosen automatically.
- Changing `src/render/page.ts` or `renderer.ts` re-renders every cached animation.

## Code

TypeScript run directly by Node (erasable syntax only, `.ts` import extensions).
`npm run typecheck`, `npm test`, `npm run db:generate` after schema changes (check the SQL:
drizzle-kit has generated a broken table copy before). Status: `docs/DEVELOPMENT_STATE.md`.
