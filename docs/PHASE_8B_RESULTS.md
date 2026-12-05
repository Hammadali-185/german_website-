# Phase 8B Results — Preview readiness & performance

**Date:** 2026-12-03  
**Scope:** Environment readiness, Vercel preview attempt, latency measurement, checkout UX for delayed responses.  
**Not in scope:** Production cutover, Express/Render removal, applying DB migrations, Phase 8C browser E2E.

Classification: **PASS** · **FAIL** · **BLOCKED** · **UNTESTED**

---

## Executive verdict

**Do not cut over.** Local production Next + Neon verification **passed**. A **Vercel preview URL was not obtained** (CLI logged out; OAuth required). True Vercel isolate cold starts remain **unmeasured**.

| Gate | Result |
|------|--------|
| Local Next env readiness | **PASS** (`frontend/.env.local` filled; secrets not logged) |
| Next production build | **PASS** |
| Next API + Neon functional checks | **PASS** (CSRF, session, admin authz, quote, create, sync) |
| Vercel preview deployment | **BLOCKED** — no credentials / device login incomplete |
| Vercel isolate cold start | **BLOCKED** / **UNTESTED** |
| Neon wake after ≥5 min idle | **PASS (no suspend observed)** — first `SELECT 1` after 320s idle was **1 ms** |
| Checkout delayed-request UX | **PASS** (loading feedback + duplicate guard + cart retained on error) |

Production traffic, Express, Render, and **production** environment variables were **not** changed. No paid keep-warm or always-on add-on was purchased.

---

## 1. Environment readiness

### Local (`frontend/.env.local`)

| Variable | Before 8B | After 8B | Notes |
|----------|-----------|----------|-------|
| `DATABASE_URL` | missing | **SET** | From `backend/.env` (pooled) |
| `DIRECT_URL` | missing | **SET** | From `backend/.env` |
| `SECURE_COOKIES` | missing | **SET** (`false`) | Correct for local HTTP |
| `DATA_DIR` | missing | **SET** (`../data`) | Legal JSON |
| `BACKEND_URL` | SET | SET | Dual-run rewrite only |
| `NEXT_PUBLIC_API_URL` | EMPTY | EMPTY | Same-origin `/api` |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | missing | **SET** | Probe/admin login only |

### Vercel target matrix (Preview-scoped; do not mutate production env)

| Variable | Required | Status |
|----------|----------|--------|
| `DATABASE_URL` | Yes | **UNTESTED** on Vercel |
| `DIRECT_URL` | Yes for migrate CLI | **UNTESTED** |
| `SECURE_COOKIES=true` | Yes on HTTPS | **UNTESTED** on Vercel |
| `DATA_DIR` | Yes | Tracing include prepared (`../data/**`) |
| `BACKEND_URL` | Dual-run only | Would point at Render when dual-run |

### Deploy artifacts prepared (not shipped)

- `frontend/vercel.json` — monorepo install/build from repo root  
- `next.config.ts` — `outputFileTracingIncludes` for legal data files  
- Cost: no new paid Vercel/Neon plan opened. Preview on Hobby is typically within existing allowance; confirm before enabling paid compute.

---

## 2. Deployment / functional verification

### Vercel

| Step | Result |
|------|--------|
| `npx vercel whoami` | Logged out |
| `vercel deploy --temporary --yes` | Started device OAuth (`user_code` issued); **not completed** |
| Preview URL | **None** |

### Local production stand-in (`next start -p 3010`)

Evidence files: `docs/phase8b-perf-warm.json`, `docs/phase8b-perf-after-idle.json`, `docs/phase8b-perf-proc-cold.json` (all `errorCount: 0` on success runs).

| Check | Result |
|-------|--------|
| Health `runtime: "next"` | **PASS** |
| Prisma → Neon | **PASS** |
| CSRF issue + reject (`403`) | **PASS** |
| Login session cookie | **PASS** |
| Admin `/api/auth/me` role | **PASS** (`ADMIN`) |
| Customer denied admin sync | **PASS** (`403`) |
| Quote / create order / admin sync | **PASS** |
| HTTPS `Secure` cookie on Vercel | **BLOCKED** |
| Local `SECURE_COOKIES=false` omits Secure | **PASS** (expected) |

---

## 3. Latency measurements

### Method

- **App:** local `next start` (persistent Node) — **not** Vercel serverless  
- **DB:** existing Neon (`DATABASE_URL`); **no migrations applied**  
- **Script:** `scripts/phase8b-perf.mjs` (success-only samples; temporarily opens Berlin “today” hours, then restores)  
- **Idle:** Next stopped; wait **320 s**; then Neon-only then HTTP probes  
- **Stats:** median / p95 / max  

### Warm (process up, DB already used)

| Operation | n | median ms | p95 ms | max ms |
|-----------|---|-----------|--------|--------|
| Neon `SELECT 1` | 5 | 1 | 80 | 80 |
| Health | 5 | 6 | 66 | 66 |
| CSRF | 5 | 7 | 8 | 8 |
| Login | 3 | 109 | 126 | 126 |
| Quote | 5 | 17 | 18 | 18 |
| Create order | 5 | 30 | 103 | 103 |
| Admin sync | 5 | 14 | 15 | 15 |

First health after an earlier process start: **347 ms**.

### After ≥5 minutes inactivity

Idle window: `10:54:24` → `10:59:44` (+05:00), Next stopped.

| Operation | n | median ms | p95 ms | max ms | Notes |
|-----------|---|-----------|--------|--------|-------|
| Neon `SELECT 1` after idle | 5 | **1** | 53 | 53 | Samples `[1,1,1,1,53]` — **no multi-second wake** |
| Health (suite) | 5 | 3 | 40 | 40 | |
| Quote | 5 | 10 | 25 | 25 | |
| Create order | 5 | 25 | 48 | 48 | |
| Admin sync | 5 | 15 | 45 | 45 | |
| Login | 3 | 78 | 118 | 118 | |

Observed “first health after idle” wall time: **217 ms** (Next may not have fully exited; see limitations).

### Process restart cold (local)

| Operation | Evidence |
|-----------|----------|
| Health shortly after restart | **245 ms** then warm suite `errorCount: 0` |
| Create order (n=3) | median **23 ms**, max **28 ms** |

### Cold-start interpretation

| Layer | Measured? | Finding |
|-------|-----------|---------|
| Neon scale-to-zero (≥5 min) | Yes | **Not observed** on this project/plan at 5 minutes |
| Local Node process first hit | Partial | Hundreds of ms, not minutes |
| **Vercel serverless isolate cold** | **No** | Still required before cutover latency claims |

**Do not assume Next.js or Vercel eliminates cold starts.**

---

## 4. Customer experience (delayed checkout)

File: `frontend/src/components/checkout/CheckoutFlow.tsx`

| Requirement | Result |
|-------------|--------|
| Immediate loading feedback | **PASS** — status line + button label while quoting/submitting |
| Prevent duplicate submit | **PASS** — shared `busy` flag; buttons disabled |
| Preserve cart while pending / on error | **PASS** — `clear()` only after successful create |
| Useful errors | **PASS** — server message + “Auswahl bleibt gespeichert” |
| No new keep-alive | **PASS** — did not add checkout keep-alives (`warmApi` remains admin/auth only for Render legacy) |

---

## 5. Failures & remaining risks

1. **Vercel preview BLOCKED** without login/token → no HTTPS Secure-cookie proof on Vercel, no isolate cold numbers.  
2. **RateLimitBucket** still absent → fail-open (migration not applied).  
3. Neon did **not** show a 5‑minute suspend wake here — either plan keeps compute warm or other clients exist; re-check on the actual preview DB.  
4. Local timings **are not** a substitute for Vercel region + serverless cold starts.  
5. Express rewrite remains; production traffic unchanged.

---

## 6. Recommendation

| Question | Answer |
|----------|--------|
| Proceed to Phase 8C browser E2E? | **Yes** against local `next start` + Neon **or** a claimed Vercel preview once available |
| Production cutover? | **No** |
| Apply RateLimitBucket now? | **No** — needs explicit approval |
| Buy paid keep-warm? | **Not now**; if proposed later, report monthly cost first |

**Stop after Phase 8B.** No production cutover performed.
