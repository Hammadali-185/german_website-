# Phase 10 — Production Deployment Rehearsal

**Date:** 2026-12-03  
**Scope:** Deployment readiness for Next.js on Vercel + Neon, with Render/Express retained as rollback.  
**Not in scope:** Production cutover · DNS change · Render/Express deletion · unapproved migrations · paid services · keep-alive traffic.

**Classification:** **VERIFIED** · **FAILED** · **NOT TESTED** · **BLOCKED**

Evidence rule: hosted/Vercel items are **BLOCKED** or **NOT TESTED** unless a live preview URL was exercised. Local Phase 8–9 results are cited only as **local** evidence and do **not** satisfy hosted verification.

---

## Final verdict

### **NO-GO for production cutover**

| Gate | Status |
|------|--------|
| Config / env checklist (source) | **VERIFIED** (audit complete; Vercel env not applied) |
| Vercel authentication | **BLOCKED** — `npx vercel whoami` → **Logged out** |
| Vercel preview deployment | **BLOCKED** — login required; no preview URL |
| Hosted browser verification | **BLOCKED** — no preview |
| Hosted checkout | **BLOCKED** — no preview |
| RateLimitBucket apply | **NOT TESTED** / awaiting approval — table still missing locally |
| Rollback procedure documented | **VERIFIED** (procedure written; not executed against production) |

**Stop condition hit:** Task 2 requires Vercel auth. User must run `vercel login` (or complete device OAuth) before preview deploy and hosted rehearsal can continue. No authentication bypass was attempted.

---

## 1. Deployment configuration audit

### Artifacts inspected

| Artifact | Finding |
|----------|---------|
| `frontend/vercel.json` | Monorepo: `installCommand` `cd .. && npm install`; `buildCommand` `cd .. && npm run build --workspace frontend`; framework `nextjs` |
| Root `package.json` | Workspaces `frontend` / `backend` / `shared`; `build` builds backend then frontend |
| `frontend/package.json` | `build`: `prisma generate` then `next build`; `postinstall` generates client |
| `frontend/next.config.ts` | `transpilePackages`, `serverExternalPackages` (`argon2`, `@prisma/client`), `outputFileTracingIncludes` for `../data/**/*`, optional **fallback** Express rewrite via `expressFallbackOrigin()` |
| `frontend/prisma/schema.prisma` | `url = env("DATABASE_URL")`, `directUrl = env("DIRECT_URL")` |
| `frontend/src/server/config/env.ts` | Zod-validated server env; `SECURE_COOKIES` default **`false`** |
| `frontend/src/lib/catalog.ts` | DB-only SSR; no Express/file production fallback (Phase 9) |
| `frontend/src/lib/public-url.ts` | Empty `BACKEND_URL` or `EXPRESS_API_FALLBACK=false` → no Express rewrite destination |
| Legal data | `data/legal-information.json` present; tracing includes `../data/**/*` |

### Rewrite / Express risk (production)

| Check | Status | Notes |
|-------|--------|-------|
| Independent deploy must not call Render | **VERIFIED** (source) | With `EXPRESS_API_FALLBACK=false` **or** empty `BACKEND_URL`, rewrite list is empty |
| Misconfig risk if `BACKEND_URL` = Render and fallback left default | **VERIFIED** (source risk) | `expressFallbackOrigin` defaults flag to `"true"` when unset — **must** set `EXPRESS_API_FALLBACK=false` and leave `BACKEND_URL` empty on Vercel |
| File-catalog silent ordering | **VERIFIED** (source) | Production path throws `CatalogUnavailableError`; no `file-*` SSR fallback |
| Secrets in client bundles | **VERIFIED** (source scan) | No `NEXT_PUBLIC_` for DB/admin/payment secrets; only `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_SOCKET_URL` (should stay empty) |

### Build notes for Vercel

- Rewrites are resolved when Next config loads (build/runtime). Set preview env **before** build so fallback does not bake a Render destination.
- `argon2` / Prisma are externalized for Node serverless.
- No `maxDuration` overrides found on Route Handlers — default Vercel function limits apply (**NOT TESTED** on hosted).

### Local env flags observed (values that are safe to report)

| Key | Local observation |
|-----|-------------------|
| `EXPRESS_API_FALLBACK` | `false` |
| `SECURE_COOKIES` | `false` (correct for local HTTP; **must be `true` on Vercel HTTPS**) |
| `NEXT_PUBLIC_API_URL` | empty |
| `NEXT_PUBLIC_SOCKET_URL` | non-empty locally — **clear/empty on Vercel** |
| `BACKEND_URL` | non-empty locally but inactive because fallback is false — **empty on Vercel** |
| `DATA_DIR` | `../data` |
| `DATABASE_URL` / `DIRECT_URL` / `ADMIN_*` | keys present (values not logged) |

---

## 2. Required environment variables (Vercel Preview checklist)

Do **not** copy production secrets into chat. Set these in the **Preview** environment only (do not overwrite Production until cutover approval).

| Variable | Required | Preview / Prod value guidance | Purpose |
|----------|----------|-------------------------------|---------|
| `DATABASE_URL` | **Yes** | Neon **pooled** connection string | Runtime Prisma |
| `DIRECT_URL` | **Yes** (migrate CLI) | Neon **direct** (non-pooled) | `prisma migrate` only; not request path |
| `SECURE_COOKIES` | **Yes** | `true` | `Secure` on `pb_session` / CSRF cookies over HTTPS |
| `DATA_DIR` | **Yes** | `../data` (or path that matches tracing) | Legal JSON for `/api/legal/*` + SSR |
| `EXPRESS_API_FALLBACK` | **Yes** | `false` | Independent Next; no Express proxy |
| `BACKEND_URL` | **Yes (as empty)** | unset / empty | Prevents silent Render fallback |
| `NEXT_PUBLIC_API_URL` | **Yes (as empty)** | empty | Same-origin `/api` |
| `NEXT_PUBLIC_SOCKET_URL` | Recommended empty | empty | Polling; Socket unused |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Optional | Preview-only if seeding/tests | Not required for serving |
| Payment `PAYPAL_*` / `STRIPE_*` / `SOFORT_*` | Optional empty | empty | Cash-only |

**Verification of live Vercel env values:** **BLOCKED** (not logged in; no project env inspected via CLI).

---

## 3. Vercel preview deployment evidence

| Step | Status | Evidence |
|------|--------|----------|
| `npx vercel whoami` | **BLOCKED** | Output: `Logged out.` Suggests `vercel login` / claim temporary deploy |
| Preview env configuration | **BLOCKED** | Cannot set without auth |
| `vercel deploy` (preview) | **BLOCKED** | Not run — auth required |
| Preview URL | **BLOCKED** | None |
| Production env untouched | **VERIFIED** (process) | No production env or DNS commands executed this phase |

**Action for user:** Authenticate with Vercel (`vercel login` or complete device OAuth), then re-run Phase 10 Tasks 2–4.

---

## 4. Hosted browser verification results

All items below are **BLOCKED** — no Vercel preview URL.  
Local Express-off browser evidence from Phase 9 is **not** counted as hosted verification.

| Surface | Hosted status |
|---------|---------------|
| Homepage | **BLOCKED** |
| Menu / categories | **BLOCKED** |
| Product listing / detail UI | **BLOCKED** |
| Offers | **BLOCKED** |
| Restaurant info / hours | **BLOCKED** |
| Delivery areas | **BLOCKED** |
| Legal pages | **BLOCKED** |
| Checkout UI | **BLOCKED** |
| Customer authentication | **BLOCKED** |
| Order tracking UI | **BLOCKED** |
| Admin login / dashboard | **BLOCKED** |
| Reports / coupons / offers admin | **BLOCKED** |
| Product / customer / order / cash desks | **BLOCKED** |
| Console / network / server logs on Vercel | **BLOCKED** |

**Local-only reference (Phase 9, Express stopped):** storefront + admin desks **passed** on `localhost:3010` — see `docs/PHASE_9_RESULTS.md`. Classification for Phase 10 hosted gates: still **BLOCKED**.

---

## 5. Checkout verification results (hosted)

| Check | Hosted status | Local reference (not hosted) |
|-------|---------------|------------------------------|
| Pickup checkout | **BLOCKED** | Phase 8C browser Nr. 305 |
| Delivery checkout (full UI) | **BLOCKED** | 8C: **UNTESTED** / API radius **PASS** |
| Required fields | **BLOCKED** | 8C browser + API |
| Optional email lowercase | **BLOCKED** | 8C / service tests |
| Delivery-area restrictions | **BLOCKED** | Partial local |
| 20 km radius | **BLOCKED** | Local API / integration |
| Cash-only | **BLOCKED** | Local browser + API |
| Server prices/fees | **BLOCKED** | Local |
| Idempotency / duplicate submit | **BLOCKED** | Local |
| Cart retain/clear rules | **BLOCKED** | Local 8C |
| PENDING + UNPAID cash | **BLOCKED** | Local |
| Order number format | **BLOCKED** | Local `PB-####` |

No new production/customer orders were created in Phase 10. No hosted test orders.

---

## 6. Security findings

| Topic | Status | Notes |
|-------|--------|-------|
| HTTPS Secure cookies on Vercel | **BLOCKED** | Unit/HTTP tests with `SECURE_COOKIES=true` **VERIFIED** locally (8A); live HTTPS preview **BLOCKED** |
| CSRF on mutations | **NOT TESTED** (hosted) | Local HTTP **VERIFIED** (8A) |
| Auth session cookies | **NOT TESTED** (hosted) | Local **VERIFIED** |
| Admin authorization | **NOT TESTED** (hosted) | Local customer `403` **VERIFIED** (8A/8C) |
| Rate limiting (multi-instance) | **FAILED** / ineffective until migration | Table missing → **fail-open** (`rateLimit.ts`); abuse risk across Vercel isolates |
| Idempotency | **NOT TESTED** (hosted) | Local service/HTTP **VERIFIED** |
| Error handling / catalog outage | **VERIFIED** (source) | Throws + `error.tsx`; hosted UX **NOT TESTED** |
| DB pooled vs direct | **VERIFIED** (source) | Runtime `DATABASE_URL`; migrate `DIRECT_URL` |
| Function limits / timeouts | **NOT TESTED** | No custom `maxDuration`; large `/menu` SSR payload is a cold-start risk |
| Realtime | **VERIFIED** (source) | Timestamp polling; Socket.IO not required |
| Production log visibility on Vercel | **BLOCKED** | No deployment |
| Secret exposure this phase | **VERIFIED** (process) | Secrets not printed |

### Checkout failure / duplicate risks (pre-cutover)

1. **Rate limit fail-open** — auth/checkout not throttled across instances until `RateLimitBucket` applied.  
2. **Forgot `SECURE_COOKIES=true`** — session cookies without `Secure` on HTTPS (config default is `false`).  
3. **`BACKEND_URL` pointing at Render with fallback enabled** — unexpected Express dependency or dual-write confusion.  
4. **Vercel cold start + heavy menu SSR** — latency / timeouts **NOT TESTED** on hosted.  
5. Idempotency is implemented, but **hosted** duplicate-submit UX **NOT TESTED**.

---

## 7. RateLimitBucket migration review

| Check | Status | Evidence |
|-------|--------|----------|
| Additive / non-destructive | **VERIFIED** | `CREATE TABLE IF NOT EXISTS "RateLimitBucket"` only |
| Matches Prisma model | **VERIFIED** | `key` PK, `count` Int default 0, `resetAt` DateTime — frontend + backend schemas |
| Matches runtime SQL | **VERIFIED** | `frontend/src/server/middleware/rateLimit.ts` |
| No unintended table changes | **VERIFIED** | Migration SQL has no ALTER/DROP on other tables |
| Safe for existing Neon | **VERIFIED** (design) | Additive; still requires **explicit approval** before apply |
| Applied | **NOT TESTED** / not applied | Prior audit: table missing |

### Exact apply command (after approval only)

```bash
cd backend
# Target Neon: set DATABASE_URL (pooled) and DIRECT_URL (direct) for that environment.
npx prisma migrate deploy
```

Prefer `DIRECT_URL` for migrate CLI per `docs/RATE_LIMIT_MIGRATION.md`.

### Rollback considerations

- Prefer leaving the table once created.  
- Optional undo (approved only): `DROP TABLE IF EXISTS "RateLimitBucket";` → fail-open again.  
- **Never** `prisma migrate reset`.

**Phase 10 did not apply this migration.**

---

## 8. Remaining blockers

1. **Vercel login** — required to deploy preview.  
2. **Preview env** — configure checklist §2 without touching Production.  
3. **Hosted browser + checkout rehearsal** — Tasks 3–4.  
4. **Approve + apply `RateLimitBucket`** on the target Neon (preview first).  
5. Confirm **Vercel cold start** and large menu SSR behavior.  
6. Confirm **`SECURE_COOKIES=true`** Set-Cookie on real HTTPS preview.  
7. Keep Render/Express healthy as rollback until cutover is separately approved.

---

## 9. Rollback procedure (Render/Express retained)

Preserve Neon data. Do **not** delete Render or Express config.

### If Next/Vercel preview or future production Next fails

1. **Leave DNS on the current production host** (today: existing Render/Express path — unchanged this phase).  
2. Keep Render Express service running.  
3. For a dual-run Next deploy that misbehaves: set `EXPRESS_API_FALLBACK=true` and `BACKEND_URL=<Express origin>` **or** remove/rename `frontend/src/app/api` and redeploy so the rewrite serves Express (see `docs/MIGRATION_ROLLBACK.md`).  
4. For independent Next that is broken: point traffic back to the known-good Express/Render deployment (DNS/hosting change only when operators explicitly cut over / roll back — **not done here**).  
5. Do not reset the database.  
6. If `RateLimitBucket` was applied and must be undone for rate-limit-only reasons, drop that table only with approval; prefer leaving it.

### What Phase 10 did **not** change

- Production DNS  
- Render service lifecycle  
- Production Vercel env  
- Database schema (no migrate deploy)

---

## 10. Summary table

| Deliverable area | Verdict |
|------------------|---------|
| 1. Config audit | **VERIFIED** (source) |
| 2. Env checklist | **VERIFIED** (documented); live Vercel values **BLOCKED** |
| 3. Preview deploy | **BLOCKED** |
| 4. Hosted browser | **BLOCKED** |
| 5. Hosted checkout | **BLOCKED** |
| 6. Security (hosted) | **BLOCKED** / rate-limit **FAILED** until migration |
| 7. RateLimit review | **VERIFIED** (safe to apply after approval); apply **NOT TESTED** |
| 8. Rollback doc | **VERIFIED** |
| **Cutover** | **NO-GO** |

---

**STOP.** No production cutover, no Render retirement, no unapproved database migration, no DNS change.
