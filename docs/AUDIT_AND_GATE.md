# Phase 1 Audit Summary & §25 Feasibility Gate Plan

**Audit Date:** 2026-12-24 17:55 IST  
**Competition Target:** 2026-12-26 23:59 IST (internal submit-ready target; rules text vs 2026-12-27 dashboard noted)  
**Live Availability Requirement:** Through 2027-01-31

---

## 1. Repository & Workspace Audit (§2.1–2.3)

- **Workspace status:** Greenfield project created at `/Users/eklavyasinha/.gemini/antigravity/scratch/krikbuzz-live` on 2026-12-24. No pre-existing code, dependencies, or unrelated assets inside this project folder.
- **Fresh-repo compliance [BRIEF]:** Git repository initialized on 2026-12-24 (`main` branch), strictly after the 2026-12-21 00:00 IST competition window open.
- **Unfinished/broken/insecure code:** None pre-existing (greenfield). `.gitignore` and `.env.example` created with zero secret values.

## 2. Environment & Tooling Inventory (§2.4)

Verified on local machine (`macOS`, arm64/Unix shell):
- **Runtimes & Package Manager:** Node.js `v24.22.3`, npm `11.19.1`, Python `3` (system).
- **VCS & GitHub CLI:** `git 2.54.0`, `gh` installed at `/opt/homebrew/bin/gh` (note: sandbox blocked reading `~/.config/gh/config.yml`; host auth status still needs verification).
- **Local DB/Containers:** `sqlite3` installed via Homebrew; `psql`, `postgres`, `docker` are **not** installed locally.
- **Deployment CLIs:** `render`, `flyctl`, `railway`, `oci`, `supabase`, `vercel` CLIs are **not** installed locally.
- **CodeRabbit:** `coderabbit` CLI is **not** installed locally; the `coderabbit` Antigravity plugin MCP server (`coderabbit_coderabbit`) is installed and **waiting on user sign-in**.
- **AI Docs & SDK Reference:** `gemini-api_gemini-api-docs` MCP is connected. Verified current SDK (`@google/genai >= 3.8.0`), current Gemma models (`gemma-4-31b-it`, `gemma-4-26b-a4b-it`), and current fast Gemini models (`gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-helium`). Deprecated SDK `@google/generative-ai` and legacy `gemini-2.5-*` / `gemini-2.0-*` / `gemini-1.5-*` models will NOT be used.
- **Browser Testing:** Built-in `browser` subagent is available; Playwright can be added as a local devDependency (`@playwright/test`) during testing phase.
- **Environment Secrets:** Confirmed none of `DATABASE_URL`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY` are exported in the default shell environment yet.

## 3. Primary Stack Decision (§2.6 & §23)

**Chosen Stack:** Single long-lived **Node.js + Express + TypeScript + `ws`** backend serving REST API (`/api/*`), WebSocket hub (`/ws`), in-process drift-corrected ball simulator (`demo`), and the compiled **Next.js (App Router, React, TypeScript)** static frontend bundle on one origin (`PORT`), backed by **PostgreSQL** (`pg` parameterized queries + numbered SQL migrations).

**Justification (for ARCHITECTURE.md):**  
Using one TypeScript monolith across Express, `ws`, and PostgreSQL eliminates cross-service network hops and CORS/cookie split-origin fragility while letting the simulator persist a delivery inside a Postgres transaction and fan it out to 50+ WebSocket sockets in the same process well under the 1-second budget. Choosing explicit parameterized `pg` queries and numbered SQL migrations over a heavy ORM keeps memory footprint low for free-tier hosting, avoids hidden N+1 queries, and keeps every SQL statement, lock, and index inspectable line-by-line during the walkthrough. Next.js App Router builds the responsive, code-split frontend (`output: 'export'` served by Express in production, or Next dev server proxying `/api` and `/ws` in development) without running two runtime servers in memory-constrained free hosting.

## 4. §25 Feasibility Gate — Open Blockers Before Feature Code

Per §25, **feature implementation is gated** on resolving and testing:

1. **Hosting Selection (§25.1):**
   - Option 1 (Preferred): **Oracle Cloud Always Free VM** (requires verification card + regional capacity; runs 24/7 with no sleep).
   - Option 2 (Fallback): **Render Free** + external HTTP pinger (`/api/health` every 10 min) + portable `Dockerfile`, accepting and documenting residual sleep risk.
   - *Action needed:* User confirmation on Oracle Cloud availability vs Render Free, plus deployment target access.
2. **PostgreSQL Hosting (§23.1 & §25.1):**
   - Supabase Free (`DATABASE_URL`) or self-hosted Postgres on Oracle VM. (Render Free Postgres expires in 30 days—before 2027-01-31—so it is rejected.)
   - *Action needed:* Provision DB and provide/set `DATABASE_URL` in local `.env` and hosting platform env.
3. **AI Quota Audit & Benchmark (§25.2):**
   - Target: 1 ball / 3s = 20 RPM = ~28,800 balls/day.
   - *Action needed:* User to confirm which free-tier AI key(s) (`GEMINI_API_KEY`, `GROQ_API_KEY`, etc.) are available and check AI Studio / Groq console rate limits (RPM/RPD/TPM). Then run the 30-min (600-ball) commentary benchmark before locking the commentary cadence & rotation config.
4. **CodeRabbit Sign-In (§0):**
   - Sign in to the `coderabbit` plugin MCP so automated reviews can run after key phases.
