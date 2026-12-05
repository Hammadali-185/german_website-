# Pizza Blitz — Express → Next.js Migration Checklist

Status legend: `[ ]` pending · `[~]` in progress · `[x]` done · `[-]` deferred/N/A

## Phase 0 — Baseline

- [x] Repository inspected
- [x] Conflicts documented (cash-only policy; rewrite vs Route Handlers; PayPal env)
- [x] Express kept operational
- [x] Checklist created

## Phase 1 — Server infrastructure

- [x] `frontend/prisma/schema.prisma` (synced from backend)
- [x] Prisma singleton `frontend/src/server/db/prisma.ts`
- [x] Env / HttpError / cookies / CSRF / apiRoute / DB rate-limit helper
- [x] `GET /api/health` (`runtime: "next"`)
- [~] `prisma generate` blocked locally by Windows DLL lock (stop backend node, then `npm run db:generate` in frontend)

## Phase 2 — Public APIs

- [x] Categories / products / offers / restaurant / hours / legal
- [x] Delivery areas / suggest / check
- [x] Payment methods (cash-only)

## Phase 3 — Authentication

- [x] CSRF / register / login / logout / me
- [x] Addresses

## Phase 4 — Checkout & orders

- [x] Quote / create / my-orders / track / notifications / contact
- [x] PayPal reference rejected (cash-only)
- [x] Express `payment-methods` also cash-only for dual-run consistency

## Phase 5 — Admin APIs

- [x] Catch-all `app/api/admin/[...path]` → `handleAdminRequest`
- [x] PayPal verify/fail admin endpoints return 503 (cash-only)

## Phase 6 — Timestamp sync

- [x] `GET /api/admin/orders/sync`
- [x] `GET /api/orders/track/:token/sync`
- [x] Admin / checkout / account polling clients
- [x] Socket.IO client usage removed from those UIs
- [x] Cash collect bumps `Order.updatedAt`
- [ ] Full kitchen shift verification (manual)

## Phase 7 — Test & preview

- [x] Frontend `tsc --noEmit` pass
- [x] `next build` pass
- [x] Backend checkout integration tests pass (cash-only)
- [ ] Vercel preview with `DATABASE_URL` / `DIRECT_URL` / `SECURE_COOKIES=true`
- [ ] Apply additive migration `20261203120000_rate_limit_bucket` on each env (**needs approval**)
- [~] Local `prisma generate` may need a stopped Node process if Windows locks the query engine DLL

## Phase 8 — Cutover (**NEEDS EXPLICIT APPROVAL**)

- [ ] Remove rewrite / Render / Express / Socket.IO server
- [ ] Remove `BACKEND_URL` / socket env
- [ ] Update README

## Additive DB change (not applied to production)

Migration: `backend/prisma/migrations/20261203120000_rate_limit_bucket`

- Creates `RateLimitBucket` only
- No drops, no data rewrite
- Apply with `prisma migrate deploy` only after you approve per environment

## Rollback

See `docs/MIGRATION_ROLLBACK.md`
