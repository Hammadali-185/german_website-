# Next.js Backend Migration — Implementation Readiness Audit

**Date:** 2026-12-04  
**Scope:** Local Next.js App Router Route Handlers + Prisma vs Express on Render; readiness for Vercel → Neon cutover.  
**Method:** Read-only inspection of source, git tracking, and prior production diagnostics. No code changes, installs, migrations, env edits, or deploys.

**Target architecture:** Browser → Vercel Next.js → Next Route Handlers → Neon (Prisma).  
**Constraint:** Render/Express remains available until migration is fully verified.

---

## 1. Overall verdict: **NOT READY**

Local implementation coverage for cash-first storefront + admin is largely complete and Vercel-shaped (Node Route Handlers, DB sessions, polling). Cutover is **blocked** because:

1. The Next API migration is **not in git** (0 tracked files under `frontend/src/app/api`, `frontend/src/server`, `frontend/prisma`) — production cannot deploy it.
2. Production Vercel still uses the **old Express rewrite**; live `/api/*` fails with `DNS_HOSTNAME_RESOLVED_PRIVATE` when rewrite targets a private host.
3. Production Neon lacks `RateLimitBucket` (migration exists locally, not in production history).
4. Cutover env risks: `SECURE_COOKIES` default `false`, `EXPRESS_API_FALLBACK` defaults **on** when unset if `BACKEND_URL` is set.
5. Intentional **cash-only** forks disable manual PayPal on Next (503) while Express still implements verify/fail/reference.

**Classification key:** BLOCKER · HIGH · MEDIUM · LOW

---

## 2. Missing API endpoints

### Express-only (no Next Route Handler)

| Method | Path | Severity | Notes |
|--------|------|----------|-------|
| POST | `/api/realtime/ticket` | **MEDIUM** | Express `realtime.routes.ts`. Ticket helper exists in Next (`frontend/src/server/services/realtime/access.ts`) but **no** `route.ts`. Storefront no longer imports `openSocket`; polling replaces Socket.IO. Only needed if Socket.IO client is re-enabled. |

### Partial / stubbed on Next (handlers exist, behavior not Express-equivalent)

| Method | Path | Severity | Notes |
|--------|------|----------|-------|
| POST | `/api/orders/track/:token/paypal-reference` | **HIGH** (if PayPal required) / **LOW** (cash-only policy) | Next intentionally throws 503 `PAYMENT_NOT_CONFIGURED` (`paypal-reference/route.ts` L10–14). Express calls `submitPaypalTransactionId`. |
| POST | `/api/admin/orders/:id/paypal/verify` | same | `admin-http.ts` L255–257 → 503; Express calls `verifyPaypalPayment`. Services imported then voided (L480–481). |
| POST | `/api/admin/orders/:id/paypal/fail` | same | `admin-http.ts` L259–261 → 503. |
| GET | `/api/health` | **LOW** | Next returns `{ ok: true, runtime: "next" }` vs Express `{ ok: true }`. |

### Next-only (no Express counterpart — intentional for Vercel)

| Method | Path | Notes |
|--------|------|-------|
| GET | `/api/orders/track/:token/sync` | Timestamp polling for customer tracking. |
| GET | `/api/admin/orders/sync` | Timestamp polling for admin desk. |

### Coverage summary

| Surface | Status |
|---------|--------|
| Public catalog, restaurant, delivery, legal, payments/methods | Next handlers present |
| Auth + addresses | Next handlers present |
| Orders quote/create/track/my-orders/contact/notifications | Next handlers present |
| Admin (stats, reports, coupons, catalog, customers, hours, areas, promotions, messages, order status, cash collect) | Via `admin/[...path]` + `admin-http.ts` |
| Socket ticket | **Missing** on Next |
| Manual PayPal submit/verify/fail | **Stubbed 503** on Next |

No Next **server** code fetches Express/`BACKEND_URL`/`localhost:4000`. Optional Express reachability is only via `next.config.ts` **fallback** rewrite when `expressFallbackOrigin()` is non-empty.

---

## 3. Behavior differences from Express

| Area | Verdict | Severity | Evidence |
|------|---------|----------|----------|
| Registration / login / session cookies | **PARITY** | — | Mirrored auth services; `pb_session` DB sessions |
| Admin role checks | **PARITY** | — | `apiRoute({ auth: "admin" })` / `assertAdmin` |
| CSRF (`pb_csrf` + `x-csrf-token`) | **PARITY** | — | `api-route.ts` enforceCsrf; dedicated csrf route |
| Cookie SameSite/HttpOnly + `SECURE_COOKIES` | **PARITY** (config-sensitive) | **HIGH** if env wrong | Default `SECURE_COOKIES=false` in `env.ts` |
| Products / categories / variants / extras / promotions | **PARITY** | — | Shared-shaped services |
| Cart = client; server re-price on quote/create | **PARITY** | — | `orders.service.ts` |
| Checkout / order create | **PARITY** | — | Same Zod + Prisma flow |
| Order idempotency | **PARITY** | — | `idempotencyKey` unique + P2002 recovery |
| Delivery area / distance / pickup fee | **PARITY** | — | `@pizzablitz/shared` + delivery services |
| Coupon validate / redeem | **PARITY** with race nuance | **MEDIUM** | `FOR UPDATE` on coupon; maxRedemptions count can race |
| Cash payment + admin cash collect | **PARITY** (+ Next bumps `Order.updatedAt` for polling) | — | |
| Manual PayPal | **DIFFERS** | **HIGH** if product needs PayPal | Cash-only stubs on Next |
| Order tracking read | **PARITY** | — | |
| Live order updates | **DIFFERS** | **MEDIUM** | Express: Socket.IO + outbox drain. Next: HTTP polling; `schedulePublish` no-op |
| Admin order status | **PARITY** | — | |
| Revenue / reporting / analytics | **PARITY** | — | |
| Notifications / contact | **PARITY** | — | Contact still `{ emailed: false }` |
| Rate limiting | **DIFFERS** | **HIGH** until table exists | Express in-memory; Next DB + **fail-open** |
| Realtime ticket / Socket.IO server | **DIFFERS** | **MEDIUM** | Not on Vercel; dead `openSocket` helper remains |
| Catalog SSR | **DIFFERS** (improvement) | — | Next `catalog.ts` loads Prisma directly (no Express HTTP / file fallback in prod path) |
| Express bootstrap `ensureCatalogReady` | **DIFFERS** | **LOW** | Express-only startup; Next assumes seeded Neon |
| Admin system status copy | **DIFFERS** | **LOW** | Still claims Socket.IO `active` (`system.service.ts`) |

---

## 4. Critical security issues

| Finding | Class | Notes |
|---------|-------|-------|
| Migration not deployed; production `/api` broken / rewrite to private host | **BLOCKER** | Live `X-Vercel-Error: DNS_HOSTNAME_RESOLVED_PRIVATE` (prior audit) |
| `SECURE_COOKIES` defaults to `"false"` | **HIGH** | Must be `true` on Vercel HTTPS or cookies omit `Secure` |
| Rate limit fail-open without `RateLimitBucket` | **HIGH** | Auth/order abuse not throttled across isolates |
| `EXPRESS_API_FALLBACK` defaults to enabled when unset | **HIGH** | With `BACKEND_URL` set, unmatched `/api` can hit Render unexpectedly |
| Coupon `maxRedemptions` concurrency | **MEDIUM** | Possible oversell under parallel checkouts |
| Tracking token = capability URL | **MEDIUM** | By design; leaked token reads order; rate-limited |
| Admin catch-all gated `auth: "admin"` | OK | |
| CSRF on non-GET by default; no `csrf: false` in API tree | OK | |
| Order/address IDOR mitigated by `userId` scoping | OK | |
| Checkout idempotency key | OK | |
| Legal page allowlist | OK | |

---

## 5. Neon / Prisma concerns

| Finding | Class | Notes |
|---------|-------|-------|
| `frontend/prisma/` **untracked** (0 git files) | **BLOCKER** | Vercel cannot `prisma generate` from missing schema |
| Schemas backend ↔ frontend **byte-identical** | OK | Safe shape match for existing Neon tables |
| Production history through `20261203000000_paypal_manual_payment` | OK | Matches shared business schema |
| `20261203120000_rate_limit_bucket` **not** in production history | **HIGH** | Additive only; optional for R/W, required for real rate limits |
| Frontend has **no** `prisma/migrations` folder | OK / process risk | Migrate deploy must stay on **backend** workspace |
| Runtime `PrismaClient` uses `DATABASE_URL` (pooled) | OK | Documented in `.env.example` |
| `DIRECT_URL` for migrate CLI / schema `directUrl` | OK | Runtime env allows fallback to `DATABASE_URL` |
| Missing `RateLimitBucket` → fail-open, no hard crash | OK (by design) | `rateLimit.ts` L36–39 |
| No Neon serverless driver adapter | **MEDIUM** | Standard Prisma per isolate; rely on pooler URL + short-lived functions |
| Production does not pin Prisma on `globalThis` | **LOW** | Acceptable for serverless; each isolate creates client |
| Vercel build has **no** `migrate deploy` | **BLOCKER** (process) | Schema apply is out-of-band; must not be forgotten for RateLimitBucket |

**Answer to “can frontend Prisma R/W production Neon without schema change?”**  
Yes for tables already migrated through PayPal manual payment. No destructive FE/BE schema drift. Only optional additive table is `RateLimitBucket`.

**Prisma Client generation without applying migrations:** Yes — `prisma generate` is schema-only (`frontend/package.json` `build` / `postinstall`).

---

## 6. Vercel compatibility issues

| Finding | Class | Notes |
|---------|-------|-------|
| All inspected API routes use `runtime = "nodejs"` + `force-dynamic` | OK | |
| No Socket.IO **server** in Next; publish no-op | OK for polling model | |
| `socket.io-client` still a dependency; `openSocket` unused | **MEDIUM** | Dead path / bundle noise |
| `RealtimeOutbox` rows may accumulate (writers still insert; drain no-op) | **MEDIUM** | Hygiene / growth |
| Legal JSON read-only + `outputFileTracingIncludes: ../data/**` | OK | Local `next.config.ts` |
| `argon2` in `serverExternalPackages` | OK | |
| No cron / long-lived jobs in Next | OK | Client polling instead |
| Heavy SSR: `loadSite()` Prisma on pages | **HIGH** | Cold start / latency / cost on large catalog |
| Dynamic admin `[...path]` and `[token]` params | OK | Next 15 async `params` pattern |
| In-memory Express rate limit cannot be used on Vercel | OK | Replaced by DB buckets (when migrated) |

**Nothing found that requires a persistent Node process for the cash + polling target architecture.** Socket.IO push and Express outbox drain are the main things that **cannot** move to Route Handlers as-is.

---

## 7. Build / deployment configuration issues

| Finding | Class | Notes |
|---------|-------|-------|
| Next API + server + frontend prisma + `vercel.json` **uncommitted/untracked** | **BLOCKER** | Cannot ship migration |
| Local `next.config.ts` / `public-url.ts` / `package.json` modified, not on `origin/master` | **BLOCKER** | Origin still always-rewrites `/api` to `backendOrigin()` → localhost default |
| `frontend/vercel.json` untracked | **HIGH** | Monorepo install/build: `cd .. && npm install` / `npm run build --workspace frontend` |
| Root `build` builds backend then frontend; Vercel should use workspace frontend only | **MEDIUM** | Confusion risk |
| Production currently Express-rewrite architecture | **BLOCKER** | Migration not deployed |

### Environment variable **names** referenced in frontend code

| Name | Referenced in |
|------|----------------|
| `DATABASE_URL` | `frontend/src/server/config/env.ts` |
| `DIRECT_URL` | `env.ts` |
| `DATA_DIR` | `env.ts` |
| `ADMIN_EMAIL` | `env.ts` / tests |
| `ADMIN_PASSWORD` | `env.ts` / tests |
| `SECURE_COOKIES` | `env.ts` |
| `PAYPAL_RECEIVER_EMAIL` | `env.ts` |
| `PAYPAL_CLIENT_ID` | `env.ts` |
| `PAYPAL_CLIENT_SECRET` | `env.ts` |
| `STRIPE_SECRET_KEY` | `env.ts` |
| `SOFORT_API_KEY` | `env.ts` |
| `NEXT_PUBLIC_API_URL` | `frontend/src/lib/public-url.ts` |
| `NEXT_PUBLIC_SOCKET_URL` | `public-url.ts` |
| `BACKEND_URL` | `public-url.ts`, `next.config.ts` |
| `EXPRESS_API_FALLBACK` | `public-url.ts`, `next.config.ts` |
| `NODE_ENV` | `frontend/src/server/db/prisma.ts` |

**Cutover Vercel intent (names only):**  
`DATABASE_URL` (pooled), `DIRECT_URL` (direct, migrate jobs), `SECURE_COOKIES=true`, `DATA_DIR=../data`, `EXPRESS_API_FALLBACK=false`, empty `BACKEND_URL`, empty `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_SOCKET_URL`.

**Accidental Render traffic risk:** If `BACKEND_URL` points at Render and `EXPRESS_API_FALLBACK` is unset/true, fallback rewrite can send **unmatched** `/api/*` to Express. With Route Handlers present, matched paths stay on Next; missing ticket route would still proxy when fallback is on.

---

## 8. Exact blockers that must be fixed

1. **BLOCKER — Commit and push** the Next API migration:  
   `frontend/src/app/api/**`, `frontend/src/server/**`, `frontend/prisma/**`, `frontend/vercel.json`, Phase‑9 `next.config.ts` + `public-url.ts` + `frontend/package.json` (+ lockfile as needed), and related dirty frontend files required for generate/build.
2. **BLOCKER — Stop shipping production with always-on rewrite to localhost/private host.** Deploy Phase‑9 config (`fallback` only / empty rewrite when independent) and set production env so traffic is not rewritten to a private DNS name.
3. **BLOCKER — Confirm Vercel Root Directory / install** matches monorepo (`frontend` + `vercel.json` install from repo root) so `@pizzablitz/shared` and Prisma generate succeed.
4. **BLOCKER (process) — Do not rely on Vercel build to migrate DB.** Apply `RateLimitBucket` only after explicit approval via backend `prisma migrate deploy` (or equivalent), using `DIRECT_URL`.
5. **HIGH — Set `SECURE_COOKIES=true`** on Vercel before serving auth cookies over HTTPS.
6. **HIGH — Set `EXPRESS_API_FALLBACK=false` and empty `BACKEND_URL`** for Express-independent production (keep Render running separately for rollback).
7. **HIGH — Product decision on PayPal:** either accept cash-only Next stubs, or wire Next admin/customer PayPal handlers to existing `paypal-manual.service` before claiming full Express parity.
8. **HIGH — Production smoke on a preview/production deploy** proving `/api/health`, CSRF, products, checkout, admin — current production API is not healthy under the old rewrite.

---

## 9. Recommended order of fixes

1. **Decide product policy:** cash-only cutover vs restore manual PayPal on Next.  
2. **Commit** Next API + Prisma schema + vercel/next config (no secrets).  
3. **Commit** `backend/prisma` RateLimitBucket migration + schema alignment (already mirrored in both schemas).  
4. **Preview deploy** on Vercel with independent Next env (`EXPRESS_API_FALLBACK=false`, empty `BACKEND_URL`, pooled `DATABASE_URL`, `SECURE_COOKIES=true`, `DATA_DIR`). Keep production DNS / Render untouched.  
5. **Approve + apply** `RateLimitBucket` on the target Neon (preview first, then production).  
6. **Hosted smoke tests** (section 10).  
7. Only after green preview: production env cutover + deploy; keep Render Express warm for rollback (`docs/MIGRATION_ROLLBACK.md`).  
8. Post-cutover hygiene: remove or ignore dead Socket.IO client path; fix admin system status copy; consider outbox write suppression or a cleanup job.

---

## 10. Production smoke tests required before cutover

Run against a **Vercel preview** (or temporary production slot) with Express fallback **off**:

| # | Test | Expect |
|---|------|--------|
| 1 | `GET /api/health` | 200 JSON; **no** `DNS_HOSTNAME_RESOLVED_PRIVATE` |
| 2 | `GET /api/auth/csrf` | 200 + `Set-Cookie: pb_csrf` with `Secure` when `SECURE_COOKIES=true` |
| 3 | `GET /api/products?full=true` | 200 non-empty catalog |
| 4 | `GET /api/categories`, `/api/restaurant`, `/api/delivery/areas` | 200 |
| 5 | Register + login + `GET /api/auth/me` | Session cookie works cross-request |
| 6 | `POST /api/orders/quote` + `POST /api/orders` (cash, pickup) | Idempotent create; correct totals |
| 7 | Duplicate `idempotencyKey` | Same order returned, no double charge/row |
| 8 | Delivery check inside/outside area + 20 km | Matches Express rules |
| 9 | Coupon valid / expired / min subtotal | Server-side enforcement |
| 10 | Order track by token + `/sync` polling | Status updates appear without Socket.IO |
| 11 | Admin login + order status PATCH + cash collect | Admin-only; customer 403 |
| 12 | Admin reports / analytics | Non-empty sensible totals |
| 13 | PayPal paths (if cash-only) | Methods show PayPal unavailable; reference/verify return 503 |
| 14 | PayPal paths (if re-enabled) | Customer reference + admin verify/fail match Express |
| 15 | Contact + notifications | Persist; no email claimed falsely |
| 16 | Rate limit (after migration) | Auth burst → 429; before migration → fail-open documented |
| 17 | Legal pages + `/api/legal/*` | 200 with traced `data/` |
| 18 | Hard refresh storefront Network tab | No `/api` 404s; no rewrite to Render |

**Rollback check:** With Render still up, document how to re-enable Express fallback or DNS without `migrate reset`.

---

## Appendix A — Endpoint comparison (condensed)

Express mounts (`backend/src/app.ts`): `/api/health`, product/restaurant/delivery/auth/order/payment/realtime routers, `/api/admin/*`.

Next dedicated handlers: 31 `route.ts` files under `frontend/src/app/api/**` (local, untracked).  
Admin: `frontend/src/app/api/admin/[...path]/route.ts` → `handleAdminRequest` in `admin-http.ts`.

| Category | Express | Next |
|----------|---------|------|
| Health | yes | yes (partial body) |
| Catalog + offers | yes | yes |
| Restaurant + hours + legal | yes | yes |
| Delivery | yes | yes |
| Auth + addresses | yes | yes |
| Orders + notifications + contact | yes | yes (+ sync) |
| Payments methods | yes | yes (cash-only availability) |
| Realtime ticket | yes | **missing** |
| Admin CRUD / ops | yes | yes (PayPal verify/fail stubbed) |

---

## Appendix B — Git tracking snapshot (audit time)

| Path | Tracked on `origin` / HEAD |
|------|----------------------------|
| `frontend/src/app/api/**` | **0** |
| `frontend/src/server/**` | **0** |
| `frontend/prisma/**` | **0** |
| `frontend/vercel.json` | untracked |
| `frontend/next.config.ts` | dirty vs origin (Phase 9 local) |
| `backend/prisma/migrations/20261203120000_rate_limit_bucket/` | untracked |

---

## Appendix C — Prior related docs

- `docs/PHASE_9_RESULTS.md` — Express-off local PASS; rewrite lessons  
- `docs/PHASE_10_DEPLOYMENT_REHEARSAL.md` — hosted rehearsal NO-GO / blocked  
- `docs/MIGRATION_ROLLBACK.md` — Express retained rollback  
- `docs/RATE_LIMIT_MIGRATION.md` — additive `RateLimitBucket` apply notes  

---

**STOP.** No application code, env, schema, or deploy was modified by this audit. Render/Express must stay available until the blockers above are cleared and smoke tests pass.
