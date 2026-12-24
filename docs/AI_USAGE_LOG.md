# Krikbuzz Live — AI Usage Log

Honest log of AI assistance used during development, what was verified manually, and what was corrected or rejected.

## 2026-12-24 — Day 1 (Phase 1 Audit, Gate Skeleton & Test Harnesses)

- **Tools used:** Antigravity agent (Gemini Hydrogen), `gemini-api_gemini-api-docs` MCP.
- **Where AI helped:**
  - Audited local tooling/runtimes (`Node v24.22.3`, `npm 11.19.1`, `git 2.54.0`, missing local Docker/Postgres/CodeRabbit CLI).
  - Verified `@google/genai` SDK `3.12.0` TypeScript declarations (`CreateModelInteraction`) and active model IDs (`gemma-4-31b-it`, `gemma-4-26b-a4b-it`, `gemini-3.5-flash-lite`).
  - Built Phase 1 Express + `ws` + PostgreSQL skeleton, T20 delivery engine + state reconstruction, quota-aware AI queue + deterministic fallback, Dockerfile, `render.yaml`, and 5 automated test/gate scripts.
- **Bugs caught and fixed during execution:**
  - `npm install @google/genai` initially installed `1.52.0` from `^1.0.0`; upgraded to `3.12.0` (`>= 3.8.0`).
  - `envSchema` rejected `PORT=0` for ephemeral test ports; fixed to `min(0)`.
  - `npm audit --omit=dev` flagged `zod < 4.6.6` high vulnerability; upgraded `zod` to `^4.x` (`found 0 vulnerabilities`).
  - `QuotaAwareAiQueue.drainAndStop()` left waiting rate-slot promises hanging past `db.close()`; added `slotAbortResolvers` cancellation + `waitForIdle()` so all 20 mock-benchmark balls reconciled cleanly (`2` AI + `18` fallback).
  - `tests/integration/wsReplayRace.test.ts` initially ran `Promise.all([step(), ...])` which collided on the single-tick guard; updated test to step sequentially while replaying.
- **Real verification executed:**
  - `vitest run`: `6/6` suites, `20/20` tests passed locally.
  - Built server (`dist/server/src/index.js`) verified at 3s tick cadence: 50-client WS fan-out `max=2ms` spread, `verify-live` reconnect replay passed, graceful `SIGTERM` shutdown passed.
  - Supabase Free PostgreSQL verified via `npm run db:init` (`001_init.sql` applied, `Index Only Scan using uq_balls_match_seq`).
  - Live Gemini/Gemma API inspection revealed `gemma-4-26b-a4b-it` / `gemma-4-31b-it` require `models.generateContent` with `ThinkingLevel.MINIMAL` (otherwise thinking exhausts `maxOutputTokens`) and Google API enforces `>=10000ms` server timeout (`400 INVALID_ARGUMENT` below 10s). Fixed in `server/src/services/ai/provider.ts` and started 600-ball / 30-min benchmark in background.
