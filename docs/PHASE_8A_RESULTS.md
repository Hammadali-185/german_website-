# Phase 8A Results — Pre-cutover blocker resolution

**Date:** 2026-12-03  
**Scope:** Resolve documented blockers from `PRE_CUTOVER_AUDIT.md`.  
**Not in scope:** Phase 8B (Vercel preview), Phase 8C (browser E2E), production cutover, applying DB migrations.

Classification legend: **PASS** · **FAIL** · **BLOCKED** · **UNTESTED**

---

## Executive verdict

Phase 8A **closed the HTTP CSRF/cookie/auth/checkout evidence gap** and **documented** RateLimitBucket + env configuration.  

**Still blockers before cutover approval:**

1. `RateLimitBucket` table **not applied** on the audit Neon DB (instructions ready; awaiting approval).
2. Frontend `.env.local` still **missing** `DATABASE_URL` / `DIRECT_URL` (tests load `backend/.env` instead).
3. Phase 8B cold-start / Vercel preview **not started** (per stop-after-8A rule).
4. Admin pageSize **200** is **not a confirmed live-product requirement** — keep max **50** until product owner confirms.

Production traffic, Express, and Render were **not** changed.

---

## 1. RateLimitBucket migration

| Check | Result | Evidence |
|-------|--------|----------|
| Migration file exists & additive only | **PASS** | `backend/prisma/migrations/20261203120000_rate_limit_bucket/migration.sql` — `CREATE TABLE IF NOT EXISTS` only |
| Matches Prisma model (backend + frontend) | **PASS** | `key` PK, `count` Int default 0, `resetAt` DateTime |
| Matches runtime SQL in `rateLimit.ts` | **PASS** | `SELECT` / `INSERT … ON CONFLICT ("key")` / `UPDATE … RETURNING "count"` |
| Applied on audit DB | **FAIL** (expected) | `AUDIT_RATE_LIMIT_TABLE_EXISTS false`; Postgres `42P01` |
| Safe apply instructions prepared | **PASS** | `docs/RATE_LIMIT_MIGRATION.md` — **not** auto-applied |
| Fail-open when table missing | **PASS** | `rate-limit-fail-open.test.ts` + live HTTP login/order still succeed |
| Fail-open on generic DB errors | **PASS** | `rate-limit-behavior.test.ts` mocked `connection reset` |
| 429 when shared count exceeds limit | **PASS** | Mocked multi-instance increments → `HttpError 429 RATE_LIMIT` |
| Live multi-instance enforcement on Neon | **BLOCKED** | Requires approved `migrate deploy` of RateLimitBucket |

---

## 2. Environment variables

### Observed local state (2026-12-03)

| Source | Keys present |
|--------|----------------|
| `frontend/.env.local` | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SOCKET_URL`, `BACKEND_URL` only — **no** `DATABASE_URL` / `DIRECT_URL` / `SECURE_COOKIES` / `DATA_DIR` |
| `backend/.env` | Full server set including `DATABASE_URL`, `DIRECT_URL`, `SECURE_COOKIES`, `ADMIN_*`, payment stubs |
| Vitest | Loads `backend/.env` via `load-backend-env.ts` so Next server tests can query Neon |

### Required configuration

#### Local development (Next owns `/api`)

Copy `frontend/.env.example` → `.env.local` and set:

| Variable | Required | Notes |
|----------|----------|-------|
| `DATABASE_URL` | **Yes** | Neon **pooled** URL for Prisma runtime |
| `DIRECT_URL` | Recommended | Neon **direct** URL for migrate CLI; may equal `DATABASE_URL` locally |
| `SECURE_COOKIES` | Yes | `false` on `http://localhost` |
| `DATA_DIR` | Yes | Usually `../data` (legal JSON) |
| `BACKEND_URL` | Dual-run only | Express rewrite fallback; keep until cutover |
| `NEXT_PUBLIC_API_URL` | Dual-run | Prefer blank (same-origin `/api`) |
| `NEXT_PUBLIC_SOCKET_URL` | No | Deprecated; leave blank |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Optional | Seed / admin login tests |
| PayPal / Stripe / Sofort keys | No | Cash-only; leave empty |

#### Vercel (preview / production Next)

| Variable | Required | Notes |
|----------|----------|-------|
| `DATABASE_URL` | **Yes** | Neon pooled |
| `DIRECT_URL` | **Yes** for migrate jobs | Not used by Route Handlers at request time |
| `SECURE_COOKIES` | **Yes** | Must be `true` on HTTPS |
| `DATA_DIR` | Yes | Bundle/path strategy for legal files must be validated in 8B |
| `BACKEND_URL` | Dual-run only | Point at Render Express while rewrite remains |
| `ADMIN_*` | Optional | Not needed at runtime if admin user already seeded |
| Payment provider secrets | No while cash-only | |

| Check | Result |
|-------|--------|
| Env matrix documented | **PASS** (this section + `.env.example`) |
| Frontend local DB env complete | **FAIL** — `.env.local` still missing DB URLs |
| Vercel project env verified live | **UNTESTED** (Phase 8B) |

---

## 3. HTTP-level Route Handler tests

File: `frontend/src/server/__tests__/http-routes.integration.test.ts`  
Harness: mocked `next/headers` cookies + real Neon via `backend/.env`.

| Check | Result | Evidence |
|-------|--------|----------|
| CSRF token generation (`GET /api/auth/csrf`) | **PASS** | Body `csrfToken` + `pb_csrf` cookie; ~0–1 ms |
| CSRF rejection without / mismatched token | **PASS** | Login → `403` / `code: CSRF` |
| Login sets `pb_session` | **PASS** | Set-Cookie present; `GET /api/auth/me` returns ADMIN |
| Logout clears session cookie | **PASS** | Session cookie cleared after logout |
| Customer register + session auth | **PASS** | `201` + `CUSTOMER` on `/api/auth/me` |
| Customer denied admin sync | **PASS** | `403 FORBIDDEN` on `GET /api/admin/orders/sync` |
| Checkout order create (HTTP + CSRF) | **PASS** | `201`, `PENDING`, cash `UNPAID`, `PB-####` |
| Admin order sync (HTTP) | **PASS** | `200`, `items[]`, `nextSince` |
| Cash collection (HTTP admin) | **PASS** | `POST …/payment` `{collected:true}` → `PAID` + `paidAt` |

### Measured HTTP timings (`AUDIT_HTTP_TIMINGS_MS`, warm path)

Representative run:

| Operation | ms |
|-----------|-----|
| CSRF | 0 |
| Login | 99 |
| Register | 98 |
| Create order (HTTP) | 59 |
| Admin sync | 12 |
| Cash collect | 25 |

(Second focused run earlier: login 163, register 134, create 215 — variance expected on Neon.)

---

## 4. `SECURE_COOKIES=true` Set-Cookie evidence

File: `frontend/src/server/__tests__/secure-cookies.test.ts`

| Check | Result | Evidence |
|-------|--------|----------|
| Session cookie includes `Secure` when env true | **PASS** | `AUDIT_SECURE_SESSION_SET_COOKIE …; Secure; HttpOnly; SameSite=lax` |
| CSRF cookie includes `Secure`, not HttpOnly | **PASS** | `AUDIT_SECURE_CSRF_SET_COOKIE …; Secure; SameSite=lax` |
| `SECURE_COOKIES=false` omits Secure | **PASS** | Asserted in same suite |
| Production Vercel value live-checked | **UNTESTED** (Phase 8B) |

---

## 5. Admin pageSize 50 vs 200

| Source | pageSize behavior |
|--------|-------------------|
| Express `admin.routes.ts` | Zod `.max(50).default(20)` |
| Next `admin-http.ts` | Zod `.max(50).default(20)` (parity) |
| Admin UI `OrderDesk.tsx` | Requests `pageSize=20` |
| Coupons / customers / catalog UI | `20` or `50` max, never 200 |
| Written migration brief / prior audit ask | Mentioned “newest 200 orders” |

| Check | Result |
|-------|--------|
| `pageSize=200` rejected by Next admin API | **PASS** (negative) — Zod throws (parity with Express) |
| Confirmed product requirement for 200 | **FAIL** — no live UI or Express code requires 200; only a written migration ask |
| Behavior changed in 8A | **No** — leave max 50 until product owner explicitly confirms 200 |

**Decision:** Do **not** raise pageSize to 200 without confirmation. Paginated max 50 matches production Express + current admin UI.

---

## 6. Automated verification commands

| Command | Result |
|---------|--------|
| `cd frontend && npx vitest run` | **31/31 passed** (8 files) |
| `cd frontend && npx tsc --noEmit` | **pass** (exit 0) |
| Migration applied | **Not run** (per instructions) |
| Vercel preview / browser E2E | **Not run** (stop after 8A) |

### New / updated artifacts

- `docs/PHASE_8A_RESULTS.md` (this file)
- `docs/RATE_LIMIT_MIGRATION.md`
- `frontend/src/server/__tests__/http-routes.integration.test.ts`
- `frontend/src/server/__tests__/secure-cookies.test.ts`
- `frontend/src/server/__tests__/rate-limit-behavior.test.ts`
- `frontend/src/server/__tests__/http-cookie-jar.ts`
- `frontend/src/server/config/env.ts` — `resetEnvCache()` for tests
- `frontend/.env.example` — expanded required matrix

---

## 7. Remaining before Phase 8B / cutover

| Item | Status |
|------|--------|
| Approve + apply `20261203120000_rate_limit_bucket` | **BLOCKED** on approval |
| Set Vercel + local Next `DATABASE_URL` / `DIRECT_URL` / `SECURE_COOKIES=true` | Local **FAIL**; Vercel **UNTESTED** |
| Phase 8B preview latency (cold/warm/idle) | **UNTESTED** |
| Phase 8C browser E2E | **UNTESTED** |
| Explicit cutover approval | **Not requested** |

**Stop point:** Phase 8A complete. Do not proceed to deployment or production cutover without a new explicit instruction.
