# Rollback — Next.js API migration

Until cutover is approved:

1. Keep the Render/Express service running.
2. Optional dual-run: set `EXPRESS_API_FALLBACK=true` and `BACKEND_URL` to a **public** Express origin (e.g. Render HTTPS). Next uses a **fallback** rewrite so App Router Route Handlers (including dynamic segments) win; only unmatched `/api/*` paths proxy to Express. On Vercel/production, loopback/private `BACKEND_URL` values are **rejected** (they caused `DNS_HOSTNAME_RESOLVED_PRIVATE` 404s).
3. Express-independent deploy (default): `EXPRESS_API_FALLBACK=false` (or unset — defaults off) and empty `BACKEND_URL` so **no** `/api` rewrite is emitted; unmatched `/api` returns a Next 404.
4. To force all API traffic back to Express: temporarily remove or empty `frontend/src/app/api` (or rename the folder), enable the fallback rewrite with a public `BACKEND_URL`, and redeploy the frontend.
5. Do **not** run `prisma migrate reset`.
6. Additive migration `20261203120000_rate_limit_bucket` is optional until shared rate limiting is required. It only creates `RateLimitBucket` and does not delete data. Apply only after approval on each environment — see `docs/RATE_LIMIT_MIGRATION.md`. If applied and you must undo rate limiting only, dropping that table returns fail-open behavior (requests still succeed). Prefer leaving the table once created.
7. Socket.IO server on Express can remain until kitchen polling is verified; frontend no longer depends on it.
8. Post-deploy smoke for `/api/health`, `/api/auth/csrf`, `/api/products?full=true`: see `docs/API_ROUTING_VERIFICATION.md`.
