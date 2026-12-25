# Krikbuzz Live — AI Usage Log

Honest log of AI assistance used during development, what was verified manually, and what was corrected or rejected.

## 2026-12-24 — Day 1 (Phase 1 Audit, Phase 2 Core, CodeRabbit & Render Live Launch)

- **Tools used:** Antigravity agent (Gemini Hydrogen), `gemini-api_gemini-api-docs` MCP, `coderabbit_coderabbit` MCP.
- **Built & verified:** Express + `ws` + Postgres monolith, T20 simulator + deterministic reconstruction, quota-aware AI commentary queue, Next.js static UI (`web/`), Supabase migrations `001`–`003`, Dockerfile/Render deploy (`ee03bf1`), live `gate:live` / `gate:ws50` / browser E2E, and 600-ball / 200-ball AI benchmarks (`39.0%` baseline -> `10.0%` peak spike -> `99.5%` Gemini+Groq dual-provider).
- **Bugs caught & fixed:**
  - Upgraded `@google/genai` to `3.12.0` (`>= 3.8.0`) & `zod` to `4.x` (`0` audit vulns); switched Gemma `generateContent` to `ThinkingLevel.MINIMAL` and >=10s server timeout (`400 INVALID_ARGUMENT` fix).
  - Replaced `next/font/google` with self-hosted `.woff2` `next/font/local` + `.dockerignore` to eliminate Render Docker network build failures.
  - Resolved all `19` CodeRabbit PR #1 findings and all `9` CodeRabbit PR #3 findings (`TRUST_PROXY_HOPS`, tuple chat cursors, `lastSeq` scorecard capping, Ask player-attribution verification, Groq deprecated model refresh via live `/v1/models` audit).

## 2026-12-25 — P4 Delivery, 2h Soak, OmniRoute + OpenRouter Swap, Light Editorial UI & Final Polish

- **Completed 2-Hour Live Soak (`docs/soak-report.json`):** `7,206,594 ms`, `2,341` deliveries (`finalSeq: 2935`), `0` duplicate seqs, `0` missing gaps, `7` auto-reconnects across mid-run deployments, `691/691` `/api/health` OK.
- **P4 G2 & PWA (`a96f4f5`, `b5e46d9`):** Implemented idempotent AI Innings Summary (`3` verified highlights, `innings_summaries`), PWA Offline Scorecard (`/sw.js` bypassing `/api/*` and `/ws*`, `localStorage` fallback verified in headless Chrome over HTTPS on `0dki` during `PR #6`), and optional Voice Ask mic toggle. Deferred G1 Redis cleanly.
- **OmniRoute Router & OpenRouter `:free` Pool (`9bc286b`):** Built parallel racing (`Promise.any`), EWMA health scoring + circuit breaker, UTC-day persistent budget tracking (`004_ai_quota_budget.sql` `ai_daily_usage`), retired dead `gemma-4-31b-it` (`0/161`), and integrated OpenRouter `:free` Nemotron models (`40/day` surgical reserve verified live against `/api/v1/auth/key`).
- **Light Editorial UI Redesign (`9bc286b`):** Analyzed 7 live sports products (FotMob, Sofascore, CREX, ESPNcricinfo, Apple Sports, IPL, Cricbuzz) via real browser sessions and rebuilt styling on warm ivory (`#F6F4EF`), `#101828` hero broadcast block, `MAR` (`#0E9594`), `BLZ` (`#D9930D`), and coral `#FF5C39` accents.
- **Final Live QA & Polish (`1842b7e`, `2a07c54`):**
  - Inspected live Supabase `balls` output directly and caught `13` mid-deploy orphan `commentary IS NULL` rows plus Gemma mid-innings non-wicket hallucinations (`"finish their innings at 156/6"`, `"strikes immediately ... falls for just one"`). Added startup/periodic `reconcileStaleNullCommentary` (`0` stale nulls on live boot), client fallback aging, expanded `validateCommentaryOutput`, and fixed prompt `scoreAfter.overs`.
  - Visual screenshot verification (`1440×900` & `390×844` browser subagents) caught mobile `12th` recent ball right-edge clipping, an `11px` `.topbar` height vs `.mini-scorebar` `top: 54px` gap bleed, raw `"Cycle #"`/`"locked-in"`/`"1 runs"`/`"run_out"` strings, and mobile Batter table `SR` clipping. Fixed cleanly in `2a07c54` and re-verified `ALL PASS` across desktop, mobile, `45/45` Vitest tests, Docker `--no-cache` (`53.3s`), `npm audit` (`0` vulns), `gate:live`, `gate:ws50`, and live Supabase `0` post-`2a07c54` contradictions.
  - Cleaned synthetic E2E accounts/messages/predictions from Supabase and aligned `admin@krikbuzz.demo` / `fan@krikbuzz.demo` credentials live on `https://krikbuzz-live-0dki.onrender.com`.
- **Evaluator-Audit Remediation (`0b69575` + DB Guard):**
  - Diagnosed rolling-deploy overlap rows (`seq 27963/27964` -> `4.1` overs / `20.1` inn in Cycle 116) and single-over random bowler imbalance; enforced look-ahead `< 4` over balance (`engine.ts`), DB-level transaction caps on innings `<= 120` legal balls, bowler `<= 24` legal balls, and duplicate legal ball positions (`ballRepo.ts`), and `activeTickPromise` draining in `runner.ts` (`47/47` Vitest PASS, Docker `50.4s`, `0` vulns).
  - Eliminated mid-over single strike-keep hallucinations (`"keeps the strike"` on 1-run deliveries), truncated recap cutoffs (`isCompleteSentence` + `512` tokens + `W/R` figure checks), UI 1-ball lag / sticky-bar desync (`unifiedMatch`/`unifiedScorecard`), tab bleed, exposed internal badges, stale Over 1 copy, empty sidebar voids, and added authentic demo venue/toss/club crests. Verified across Desktop (`1440×900`) and Mobile (`390×844`) on `0dki` (`0` console errors, `0px` overflow).
