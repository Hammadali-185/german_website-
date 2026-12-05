# Pizza Blitz — Pre-Cutover Verification Audit

**Date:** 2026-12-03 (updated after Phase 8C)  
**Scope:** Phases 0–7 + 8A + 8B + 8C (no production cutover, no migrate deploy)  
**Evidence levels used below:** Verified source · Measured test · Untested · Blocker  
**Phase 8A detail:** `docs/PHASE_8A_RESULTS.md`  
**Phase 8B detail:** `docs/PHASE_8B_RESULTS.md`  
**Phase 8C detail:** `docs/PHASE_8C_RESULTS.md`

---

## Executive verdict

**Do not cut over yet.**

The Next.js server services covering checkout, cash-only payments, auth sessions, admin stats/list validation, and timestamp sync **pass automated tests against the real Neon/database URL from `backend/.env`**. Phase 8A added **HTTP Route Handler** evidence for CSRF, session cookies, customer/admin authz, checkout create, admin sync, and cash collect, plus `SECURE_COOKIES=true` Set-Cookie inspection.

However, several **cutover blockers** remain:

1. `RateLimitBucket` migration is **not applied** → rate limiting **fail-opens**. Safe instructions: `docs/RATE_LIMIT_MIGRATION.md`.
2. **Vercel preview not deployed** (CLI auth blocked) → HTTPS `SECURE_COOKIES` and **Vercel isolate cold starts** still unproven on Vercel.
3. Local `next start` + Neon warm/idle probes **passed** (see Phase 8B); Neon showed **no** multi-second wake after 5 min idle on this project — still not a substitute for Vercel cold starts.
4. Admin pageSize max remains **50**. “200” is **not** a confirmed live-product requirement.
5. Browser E2E (Phase 8C) **partially complete** — pickup checkout Nr. 305 + API status/authz; delivery UI + admin desks still thin.

---

## 1. Database and Prisma

### 1.1 Tables used by Next APIs (from source)

| Area | Tables / relations |
|------|--------------------|
| Auth / sessions | `User`, `Session`, `Address` |
| Catalog | `Category`, `Product`, `ProductVariant`, choice/extra tables via includes |
| Restaurant / legal | `Restaurant`, `OpeningHours`, `Promotion`; legal JSON via `DATA_DIR` |
| Delivery | `DeliveryArea`, `Restaurant` (+ Photon HTTP for suggest) |
| Orders / checkout | `Order`, `OrderItem`, `OrderStatusEvent`, `Payment`, `PaymentEvent`, `Coupon`, `CouponRedemption`, `Notification`, `RealtimeOutbox` |
| Contact | `ContactMessage` |
| Admin catalog/customers/reports | Same + raw SQL over `"Order"` / aggregates |
| Sync | `Order` (+ `payment` include); payment detectability via `Order.updatedAt` bump on cash collect |
| Rate limit | `RateLimitBucket` (**optional at runtime**) |

### 1.2 `RateLimitBucket`

| Question | Finding | Evidence |
|----------|---------|----------|
| Required for requests to succeed? | **No** | `consumeRateLimit` catches missing-table errors and **allows** the request (`rateLimit.ts`) |
| Migration applied on audit DB? | **No** | Test log: `AUDIT_RATE_LIMIT_TABLE_EXISTS false`; Postgres `42P01` |
| Routes that call rate limit | register, login, quote, create order, track, track sync, paypal-reference, contact | Source grep |
| If migration missing | Those routes still run; **rate limit is ineffective** | Measured fail-open test |

**Security concern:** Until the additive migration is applied, auth/order endpoints have **no shared rate limiting** across instances (worse than Express in-memory for abuse; better than nothing only if table exists).

### 1.3 `DATABASE_URL` / `DIRECT_URL`

| Check | Result | Evidence |
|-------|--------|----------|
| Prisma schema uses pooled `url` + `directUrl` | Yes | `frontend/prisma/schema.prisma` / backend schema |
| Next app runtime queries use `DATABASE_URL` | Yes | Prisma Client datasource |
| `DIRECT_URL` used for migrate CLI, not request path | Yes | No migrate calls in Route Handlers (source) |
| Frontend local env contains DB URLs | **Yes (after 8B)** | `.env.local` now includes `DATABASE_URL`, `DIRECT_URL`, `SECURE_COOKIES`, `DATA_DIR` (secrets not logged) |
| Next never auto-migrates on cold start | **Pass** | No `migrate` in server start path |

### 1.4 Destructive schema / reset

| Check | Result |
|-------|--------|
| `migrate reset` in Next path | Not present |
| Audit migration file | Additive `CREATE TABLE IF NOT EXISTS "RateLimitBucket"` only |
| Applied during this audit | **No** (per instructions) |

---

## 2. Authentication and security

| Check | Status | Notes |
|-------|--------|-------|
| Register / login / logout (DB session) | **Passed (service)** | `auth-session.integration.test.ts` — session row created/deleted |
| Session persistence / expiry field | **Passed (service)** | `expiresAt` > now on create |
| Invalid login | **Passed (service)** | Rejects wrong password |
| Admin-only Route Handler HTTP | **Passed (HTTP)** | Customer session → `403 FORBIDDEN` on admin sync; admin login → sync 200 |
| CSRF on mutations | **Passed (HTTP)** | `http-routes.integration.test.ts` — missing/mismatch → 403 CSRF; match → login/order OK |
| Guest tracking isolation | **Passed (service)** | Token A cannot sync order B |
| Rate limit multi-instance | **Failed / ineffective on live DB**; unit logic **Passed** | Table missing → fail-open; mocked shared increments enforce 429 |
| `SECURE_COOKIES=true` behavior | **Passed (Set-Cookie)** | `secure-cookies.test.ts` emits `Secure; HttpOnly; SameSite=lax` on `pb_session` |
| Diff vs Express | **Documented** | Cash-only; rate-limit store; Socket ticket route omitted; fail-open rate limit |

---

## 3. Checkout

| Check | Status | Evidence |
|-------|--------|----------|
| Delivery order create | **Passed** | Next `createOrder` integration |
| Pickup order | **Passed** | |
| Required name/phone; optional email lowercased | **Passed** | `Audit@Example.com` → `audit@example.com` |
| 20 km + exact message | **Passed** | `OUTSIDE_DELIVERY_RADIUS_MESSAGE` |
| Server prices / fees / totals | **Passed** | quote + create |
| Cash-only server reject | **Passed** | PAYPAL/CARD/SOFORT → `PAYMENT_NOT_CONFIGURED` |
| Idempotency same key | **Passed** | Same `id`; no new `trackingToken` |
| `PB-####` order code | **Passed** | Regex on `orderCode` |
| Initial `PENDING` + cash `UNPAID` | **Passed** | |
| Cart clear only after success | **Untested** | Frontend Zustand behavior not executed in this audit |
| Six UI checkout steps | **Untested (UI)** | Source still lists steps; no E2E browser run |

### Measured response times (warm DB, service/handler layer — **not** Vercel/Neon cold start)

From `AUDIT_TIMINGS_MS` on 2026-12-03 test run:

| Operation | ms |
|-----------|-----|
| `GET /api/health` (Route Handler) | **3** |
| `quoteOrder` | **16** |
| `createOrder` (delivery) | **66** |
| `createOrder` (pickup) | **26** |
| `syncAdminOrders` | **9** |
| `syncTrackedOrder` | **6** |
| Admin `stats` via `handleAdminRequest` | **101** |

**Phase 8B local `next start`:** warm create median **30 ms**; after 5+ min idle Neon `SELECT 1` median **1 ms** (no suspend observed). **Still not measured:** Vercel serverless isolate cold start / preview HTTPS.

---

## 4. Admin dashboard

| Check | Status | Notes |
|-------|--------|-------|
| Overview metrics (`/admin/stats`) | **Passed (dispatcher)** | Counts + `dailySalesCents` shape |
| Orders list | **Passed (negative)** | `pageSize=200` **rejected** by Zod (max 50) |
| Newest 200 orders requirement | **Not confirmed** | Max pageSize **50** matches Express + admin UI (`pageSize=20`). Written “200” ask alone is insufficient to change behavior |
| Polling new orders | **Source + unit** | Admin `intervalMs: 2500`; sync API tested; **no browser E2E** |
| Status change | **Passed (service)** | ACCEPTED then track sync `changed` |
| Cash collect + `paidAt` | **Passed** | |
| Reports / Berlin day boundary | **Untested** | `berlinDayStart` present; reports.csv not executed |
| Coupons / offers / catalog CRUD | **Untested** | Handlers present in `admin-http.ts` |
| Europe/Berlin sales | **Untested live** | Same function as Express; not re-validated numerically today |

---

## 5. Polling and customer tracking

| Check | Status | Evidence |
|-------|--------|----------|
| Admin ~2.5s | **Source + unit** | `AdminDashboard` `intervalMs: 2500`; fake-timer tick test |
| Track / Account ~5s | **Source** | `CheckoutFlow` / `AccountPanel` `intervalMs: 5000` |
| Visibility pause | **Source** | `hiddenIntervalMs` 20s; **no browser visibility E2E** |
| Duplicate / overlap abort | **Partial** | `AbortController` in `startPolling`; not load-tested |
| Missed updates after disconnect | **Partial** | Cursor + 2s overlap in `order-sync.ts`; not network-flaky tested |
| Payment updates | **Passed** | Cash collect bumps `Order.updatedAt`; sync path exercised |
| Terminal statuses | **Untested UI** | Checkout stops `live` flag on terminal set; not E2E |
| UI Socket.IO dependency | **Passed (source)** | No `openSocket` / `@/lib/realtime` imports under `components/` |
| Residual Socket client code | **Present unused** | `src/lib/realtime.ts` + `socket.io-client` dependency remain |

---

## 6. Route parity inventory

Legend: **IT** = implemented + automated test (service/handler) · **I** = implemented, not tested · **M** = missing · **D** = behavior differs (intentional or not)

| Express | Next | Mark |
|---------|------|------|
| GET `/api/health` | same | **IT** (handler) |
| GET `/api/auth/csrf` | same | **IT** (HTTP) |
| POST `/api/auth/register` | same | **IT** (HTTP + service) |
| POST `/api/auth/login` | same | **IT** (HTTP + service) |
| POST `/api/auth/logout` | same | **IT** (HTTP + service) |
| GET/PATCH `/api/auth/me` | same | **IT** (GET HTTP) |
| GET/POST/DELETE `/api/account/addresses*` | same | **I** |
| GET `/api/categories` | same | **I** |
| GET `/api/products` | same | **I** |
| GET `/api/products/:id` | same | **I** |
| GET `/api/offers` | same | **I** |
| GET `/api/restaurant` | same | **I** |
| GET `/api/restaurant/hours` | same | **I** |
| GET `/api/legal/:page` | same | **I** |
| GET `/api/delivery/areas` | same | **I** |
| GET `/api/delivery/suggest` | same | **I** (Photon live call untested today) |
| POST `/api/delivery/check` | same | **I** |
| GET `/api/payments/methods` | same | **IT** (cash-only policy) |
| POST `/api/orders/quote` | same | **IT** (service) |
| POST `/api/orders` | same | **IT** (service + HTTP CSRF) |
| GET `/api/orders/my-orders` | same | **I** |
| GET `/api/orders/track/:token` | same | **I** |
| GET `/api/orders/track/:token/sync` | **new** | **IT** |
| POST `/api/orders/track/:token/paypal-reference` | same | **D** — always 503 cash-only |
| GET `/api/orders/:id` | same | **I** |
| GET/POST `/api/notifications*` | same | **I** |
| POST `/api/contact` | same | **I** |
| POST `/api/realtime/ticket` | — | **M** intentional (polling replaces Socket) |
| GET `/api/admin/orders/sync` | **new** | **IT** (service + HTTP admin cookie) |
| GET `/api/admin/stats` | via `[...path]` | **IT** |
| GET `/api/admin/orders` | via `[...path]` | **IT** (pageSize validation) |
| PATCH `/api/admin/orders/:id` | via `[...path]` | **IT** (status via service in sync test) |
| POST `/api/admin/orders/:id/payment` | via `[...path]` | **IT** (service + HTTP cash collect) |
| POST `/api/admin/orders/:id/paypal/*` | via `[...path]` | **D** — 503 cash-only |
| Remaining `/api/admin/*` | via `[...path]` | **I** (dispatcher present; not individually tested) |

---

## 7. Automated tests run

| Command | Result |
|---------|--------|
| `cd frontend && npx vitest run` | **31/31 passed** (Phase 8A) |
| `cd frontend && npx tsc --noEmit` | **pass** |
| Prior `next build` (Phase 7) | **pass** (not re-run in 8A) |
| Backend Express suite | Not re-run in full this turn |

### Next-oriented tests

- `src/server/__tests__/next-checkout.integration.test.ts`
- `src/server/__tests__/auth-session.integration.test.ts`
- `src/server/__tests__/payments-cash-only.test.ts`
- `src/server/__tests__/rate-limit-fail-open.test.ts`
- `src/server/__tests__/rate-limit-behavior.test.ts` (**8A**)
- `src/server/__tests__/secure-cookies.test.ts` (**8A**)
- `src/server/__tests__/http-routes.integration.test.ts` (**8A** — CSRF/cookies/auth/checkout/admin)
- `src/lib/__tests__/order-sync-client.test.ts`

**Remaining gap:** Browser E2E and Vercel cold/warm (Phases 8B/8C), not local HTTP Route Handlers.

---

## 8. Passed / failed / untested / blockers

### Passed

- Warm-path checkout create/quote/pickup/idempotency/radius/cash-only  
- Auth session create/login/logout at service + **HTTP Route Handler** layers  
- CSRF generate/validate; login/logout cookies; customer vs admin authz  
- Admin stats + sync + cash collect (service + HTTP) + track sync isolation  
- Health Route Handler  
- `SECURE_COOKIES=true` Set-Cookie `Secure` flag  
- Rate-limit fail-open + mocked multi-instance 429 logic  
- No UI imports of Socket.IO client  
- No auto-migrate / no reset in Next path  
- Typecheck + vitest green (31 tests)  

### Failed / blockers

1. **`RateLimitBucket` not migrated** → rate limit fail-open (**blocker for abuse resistance**; instructions ready)  
2. **No `DATABASE_URL` in frontend `.env.local`** for local Next API ownership (**blocker** until set on Vercel/local)  
3. **Cold-start latency** not measured (**blocker for “no 1–2 min wait” claim on free Neon**) — Phase 8B  
4. **Admin pageSize 200** — not a confirmed requirement; keep 50 until product confirms (**decision pending**, not a code defect vs Express)  

### Untested (selected)

- Browser checkout cart clear / six steps E2E (Phase 8C)  
- Photon suggest live  
- Admin reports.csv, coupons CRUD, catalog CRUD, customers UI (browser)  
- Multi-tab polling under load  
- Vercel preview deployment + idle/cold timings (Phase 8B)  
- Live multi-instance rate limit against real `RateLimitBucket` table  

### Exact remaining blockers before Phase 8 approval

1. Approve and apply `20261203120000_rate_limit_bucket` on the target Neon DB (`docs/RATE_LIMIT_MIGRATION.md`).  
2. Complete Vercel login / preview deploy; set **Preview** env (`DATABASE_URL`, `DIRECT_URL`, `SECURE_COOKIES=true`, `DATA_DIR`) without changing production env.  
3. Re-measure cold/warm on that preview (isolate + Neon).  
4. Finish remaining Phase 8C gaps (delivery autocomplete UI, admin desk pages) or accept API coverage.  
5. Product decision: accept paginated max 50 **or** explicitly require pageSize 200.  
6. Ensure SSR catalog does not file-fallback when Express is removed.  
7. Explicitly approve Phase 8 cutover (remove rewrite/Render/Express/Socket server).

---

## Rollback note

Express rewrite and Render can remain. See `docs/MIGRATION_ROLLBACK.md`. This audit did not delete Express or change production traffic.
