# API routing verification — health / CSRF / products

Use this checklist after deploying Next with **independent** API routing (no Express rewrite).  
Do **not** treat this as cutover approval by itself.

**Hobby plan note:** Stay within Vercel’s 12 serverless-function limit by:
1. Serving all `/api/*` from one catch-all (`frontend/src/app/api/[...path]/route.ts`).
2. **Not** using `force-dynamic` on the root layout — storefront pages use ISR (`revalidate = 60`) + cached catalog reads.
Public URL paths are unchanged.

## Required Vercel env (names only — set in dashboard, not in this repo)

| Variable | Independent Next value |
|----------|------------------------|
| `EXPRESS_API_FALLBACK` | `false` |
| `BACKEND_URL` | empty / unset |
| `NEXT_PUBLIC_API_URL` | empty |
| `NEXT_PUBLIC_SOCKET_URL` | empty |
| `DATABASE_URL` | Neon **pooled** URL (**required at build + runtime**) |
| `SECURE_COOKIES` | `true` on HTTPS |
| `DATA_DIR` | `../data` |

Frontend Prisma no longer requires `DIRECT_URL` (migrate stays on backend). If the deploy log shows `Environment variable not found: DIRECT_URL` or Prisma/Neon errors during “Generating static pages”, set `DATABASE_URL` for the Production environment and enable it for **Build**.

Local unit coverage:

```bash
cd frontend
npm test -- src/lib/__tests__/public-url.test.ts src/server/__tests__/api-routing-smoke.test.ts
```

## Deployed HTTP checks

Replace `BASE` with the preview or production origin (no trailing slash).

### 1. Health

```bash
curl -sS -D - "$BASE/api/health"
```

**Pass:** HTTP 200; JSON body includes `"ok":true` and `"runtime":"next"`.  
**Fail:** 404, `X-Vercel-Error: DNS_HOSTNAME_RESOLVED_PRIVATE`, HTML error page, or proxy to Render/localhost.

### 2. CSRF

```bash
curl -sS -D - "$BASE/api/auth/csrf"
```

**Pass:** HTTP 200; JSON `csrfToken` non-empty; `Set-Cookie` includes `pb_csrf=...` with `SameSite=Lax` and `Secure` (when `SECURE_COOKIES=true`). Cookie is **not** HttpOnly.  
**Fail:** 404 / private DNS error / missing Set-Cookie / token `"pending"`.

### 3. Products (Neon)

```bash
curl -sS -D - "$BASE/api/products?full=true"
```

**Pass:** HTTP 200; JSON **array** with length &gt; 0; items include `id`, `name`, `variants`.  
**Fail:** 404 / private DNS error / empty file-catalog / Express-only response shape.

### 4. Unmatched API (no silent Express forward)

```bash
curl -sS -D - "$BASE/api/this-route-does-not-exist"
```

**Pass:** Next 404 (no successful JSON from Express; no `DNS_HOSTNAME_RESOLVED_PRIVATE`).  
With `EXPRESS_API_FALLBACK=false`, Next must **not** rewrite to Render.

## Rollback

Keep Render/Express running until cutover is verified. To dual-run again, see `docs/MIGRATION_ROLLBACK.md` (`EXPRESS_API_FALLBACK=true` + **public** `BACKEND_URL` only — never localhost on Vercel).
