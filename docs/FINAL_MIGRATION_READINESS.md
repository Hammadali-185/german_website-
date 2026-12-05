# Pizza Blitz — Final Migration Readiness Audit

**Date:** 2026-12-03  
**Phases covered:** 8A · 8B · 8C · this audit  
**Constraint:** No production cutover · no Express/Render deletion · no migration apply  

**Related:** `docs/PHASE_8A_RESULTS.md` · `docs/PHASE_8B_RESULTS.md` · `docs/PHASE_8C_RESULTS.md` · `docs/PRE_CUTOVER_AUDIT.md` · `docs/MIGRATION_ROLLBACK.md` · `docs/RATE_LIMIT_MIGRATION.md`

---

## Executive verdict

**NO-GO for production cutover.**

Local Next + Neon can run cash checkout, auth, and most storefront SSR when catalog SSR is pointed at Next. Admin desks work in the browser **only while Express is reachable**, because `afterFiles` rewrites send **dynamic** `/api/*` paths (including almost all admin APIs) to Express. Several cutover blockers remain (Vercel login, rewrite/Express coupling, `/menu` SSR crash, missing `RateLimitBucket`, unproven HTTPS cookies / Vercel cold starts).

---

## 1. Remaining Express dependencies

Classification key:

| Class | Meaning |
|-------|---------|
| **REQUIRED** | Needed for correct dual-run or post-cutover behavior as designed today |
| **LEGACY** | Dual-run / Express-era leftover; should not stay after cutover |
| **SAFE TO REMOVE** | Unused or replaceable without losing current product behavior |
| **BLOCKING** | Prevents Express-free cutover or breaks critical paths if Express stops |

### 1.1 Inventory

| Dependency | Location | Class | Notes |
|------------|----------|-------|-------|
| `rewrites()` `/api/:path*` → `backendOrigin()` | `frontend/next.config.ts` | **BLOCKING** (cutover) / **REQUIRED** (dual-run) | Next `afterFiles` rewrite runs **before dynamic App Router segments**. Static handlers (`/api/restaurant`, `/api/products`, `/api/auth/*`, …) are served by Next. Dynamic ones (`/api/admin/[...path]`, `/api/legal/[page]`, `/api/products/[id]`, …) are **proxied to Express**. With Express stopped: `Failed to proxy http://localhost:4000/...` + admin/legal/product-detail API failures. |
| `BACKEND_URL` / `backendOrigin()` | `frontend/src/lib/public-url.ts`, `.env*` | **REQUIRED** dual-run · **LEGACY** after cutover | Defaults to `http://localhost:4000` when unset. Cutover must remove rewrite + stop depending on this. |
| Hardcoded Express origins in SSR fetch | `frontend/src/lib/catalog.ts` `catalogOrigins()` | **LEGACY** / **BLOCKING** if mis-set | Always tries `BACKEND_URL`, then `127.0.0.1:4000`, then `localhost:4000`, then **file** fallback (`file-*` IDs, `orderingEnabled: false`). |
| SSR catalog via HTTP (`loadSite` / `loadAreas` / `loadLegal`) | Used by `layout`, `/`, `/menu`, `/offers`, `/delivery`, `/about`, `/contact`, `/checkout`, legal pages | **REQUIRED** today | Not Prisma-direct; depends on reachable API origin. With `BACKEND_URL=http://127.0.0.1:3010` and Express down, homepage/offers/delivery/about/contact/checkout got **DB IDs** from Next static catalog routes. |
| File catalog / legal fallback | `catalog.ts` + `data/*.json` | **LEGACY** safety net | SSR still works offline Express, but ordering is disabled; wrong for production cutover as primary path. |
| `NEXT_PUBLIC_API_URL` | env / `public-url.ts` | **SAFE** empty | Blank → same-origin `/api` (correct). Non-empty pointing at Express would be **LEGACY/BLOCKING**. |
| `NEXT_PUBLIC_SOCKET_URL` | `.env.example` | **SAFE TO REMOVE** | Documented deprecated; polling owns live updates. |
| `socket.io-client` + `frontend/src/lib/realtime.ts` | package + unused module | **SAFE TO REMOVE** | No production import of `openSocket` from app UI; checkout/admin use timestamp polling (`order-sync-client`, “Live verbunden”). |
| Server `realtimeOutbox` / `realtimeTicket` / `schedulePublish` | `frontend/src/server/services/realtime/*`, orders/payments | **LEGACY** | Outbox not drained on Vercel; not an Express HTTP dependency for the browser. |
| Admin system copy “Socket.IO” | `system.service.ts` | **LEGACY** | Misleading status text only. |
| Legal API `GET /api/legal/[page]` | Next route exists; rewrite shadows it | **BLOCKING** under dual-run rewrite | With Express down → proxy fail. Legal **pages** (`/impressum`, `/agb`, …) still SSR via `loadLegal` file/API fallback → **PASS** as HTML. |
| Product detail API `GET /api/products/[id]` | Next route exists; rewrite shadows it | **BLOCKING** under dual-run rewrite | List `GET /api/products` is static → Next. Detail is dynamic → Express. |
| Admin APIs `/api/admin/*` (except more-specific static `orders/sync` if matched) | Catch-all is dynamic | **BLOCKING** for Express-free admin | Browser admin desks **require Express today**. |
| Restaurant settings / hours / areas / promotions (storefront) | SSR + static Next routes `/api/restaurant`, `/api/restaurant/hours`, `/api/delivery/areas`, `/api/offers` | **REQUIRED** Next path works | Measured Express-down: restaurant/hours/areas/offers **200** from Next. |
| Promotions / phone-gift admin | Admin via Express rewrite | **BLOCKING** Express-free | Storefront announcement comes through restaurant payload. |

### 1.2 Server Components / Actions / proxies

| Surface | Finding |
|---------|---------|
| Server Components | Catalog/legal SSR uses `loadSite` / `loadAreas` / `loadLegal` (HTTP + file), not Server Actions. |
| Server Actions | No Express-bound Server Actions found for these domains. |
| API proxy | Sole proxy is `next.config.ts` rewrite (not a Route Handler proxy). |
| Route Handlers under `frontend/src/app/api` | Implemented for auth, orders, catalog lists, admin catch-all, legal, etc.; **many are unreachable in dual-run** because rewrite wins over dynamic segments. |

---

## 2. Admin UI test results

**Runtime:** Browser against `http://localhost:3010/admin` (Next UI).  
**Data path:** Dual-run — admin JSON served via rewrite → Express `:4000` (proven by Express-down failures + proxy logs).  
**Evidence type:** **BROWSER** = UI walked in browser · **API** = HTTP/session only (Phase 8A/8C).

| Desk / action | Result | Evidence type | Notes |
|---------------|--------|---------------|-------|
| Admin login | **PASS** | BROWSER | `/login` → session → `/admin` as Restaurant Admin |
| Admin gate (logged out) | **PASS** | BROWSER (8C) | “Bitte zuerst anmelden.” |
| Dashboard / analytics | **PASS** (Express up) · **FAIL** (Express down) | BROWSER | Metrics, open kitchen list (incl. PB-0305), charts. Express down → “Die Anfrage ist fehlgeschlagen.” |
| Reports | **PASS** (Express up) · **FAIL** (Express down) | BROWSER | 30-day report: Umsatz 157,00 €, Kassiert 31,50 €, CSV control present |
| Coupons | **PASS** | BROWSER | Create form + “Keine Gutscheine.” empty list |
| Offers | **PASS** | BROWSER | Desk loads; “Keine Produkte sind als Angebot markiert.” (admin filter; storefront offers still from catalog) |
| Catalog products | **PASS** | BROWSER | Paginated list with Verfügbar / Bearbeiten / Löschen / “Produkt anlegen” |
| Customers | **PASS** | BROWSER | 4 customers incl. Phase EightC / hammad ALi |
| Order management | **PASS** | BROWSER | List + filters; PB-0305 detail pane |
| Cash collection | **PASS** | BROWSER | “Als kassiert markieren” on PB-0305 → “Zahlung Bar · Bezahlt · 3.12.2026, 07:37:23” |
| Cash collection | **PASS** | API (8C) | Prior `PAID` + `paidAt` |
| Customer denied admin | **PASS** | API (8C) | `403` |
| Express-free admin | **FAIL** | BROWSER + logs | All dynamic `/api/admin/*` proxied to `:4000` → ECONNREFUSED |

**Important:** Admin browser **PASS** does **not** prove Next admin Route Handlers are live in dual-run. It proves the **Admin React UI + Express admin API** path.

---

## 3. SSR independence results (Express stopped)

**Setup:** Express `:4000` down · Next `next start` `:3010` · `BACKEND_URL=http://127.0.0.1:3010` · Neon via Prisma.

| Surface | Result | Evidence |
|---------|--------|----------|
| Homepage `/` | **PASS** | 200, DB product IDs, no `file-*` |
| Product listings (home / offers) | **PASS** | DB IDs in HTML |
| `/menu` · `/menu/[category]` | **FAIL** | Connection abort / 500; server log `TypeError: Cannot read properties of undefined (reading 'hasHydrated')` (`CartCatalogSync` / cart persist on SSR) — **not Express-specific** (still fails with Express up) |
| Product detail API | **FAIL** (Express down) | `/api/products/[id]` rewritten to Express |
| Product detail UX | **PARTIAL** | UI is dialog-based on listings; no separate product page required for SSR matrix |
| Offers `/offers` | **PASS** | 200 + DB IDs |
| Restaurant info (about/contact/home) | **PASS** | 200; `/api/restaurant` 200 Next |
| Opening hours | **PASS** | Footer hours on pages; `/api/restaurant/hours` 200 |
| Delivery areas `/delivery` | **PASS** | 200 + DB area IDs; `/api/delivery/areas` 200 |
| Legal pages `/impressum` `/agb` `/datenschutz` `/allergene` | **PASS** | 200 HTML via `loadLegal` (API or file). `/api/legal/*` **FAIL** Express-down (rewrite) |
| Checkout page shell | **PASS** | 200 |
| Wrong paths `/legal/*` | N/A | App uses `/impressum` etc., not `/legal/...` |

**Cutover implication:** Pointing SSR `BACKEND_URL` at Next (or replacing HTTP catalog load with direct server services) is mandatory. Leaving origins at Express after Express shutdown → file catalog → **ordering disabled**.

---

## 4. Vercel deployment blockers

| Item | Status |
|------|--------|
| `npx vercel whoami` | **Logged out** |
| Preview deploy | **BLOCKED** (Phase 8B OAuth incomplete; still blocked) |
| Vercel isolate cold start | **UNTESTED** |
| Production env on Vercel | **UNTESTED** — do not mutate production |
| `frontend/vercel.json` / tracing includes | Prepared locally; not shipped in this audit |

---

## 5. Database / Neon / cookies / rollback

### Neon

| Item | Status |
|------|--------|
| Local Next + pooled `DATABASE_URL` | **PASS** (8B/8C/this audit) |
| `DIRECT_URL` present for migrate CLI | **SET** in local `.env.local` / backend `.env` (secrets not logged) |
| Neon multi-minute wake | **PASS** locally (8B: ~1 ms after 320s idle) — not a substitute for Vercel cold starts |

### `RateLimitBucket`

| Item | Status |
|------|--------|
| Table on audit Neon | **MISSING** (`to_regclass` → `null`) |
| Runtime without table | Requests **succeed** (fail-open) |
| Migration file | Additive only — `docs/RATE_LIMIT_MIGRATION.md` |
| Applied this audit | **No** (forbidden) |
| Cutover note | **Security gap**, not a hard request-failure blocker; treat as **must-fix before trusting production abuse controls** |

### Required environment variables (Next on Vercel)

| Variable | Role |
|----------|------|
| `DATABASE_URL` | Runtime Prisma (pooled) |
| `DIRECT_URL` | Migrate CLI only |
| `SECURE_COOKIES=true` | HTTPS `Secure` on `pb_session` / CSRF cookies |
| `DATA_DIR` | Legal JSON (with `outputFileTracingIncludes`) |
| `BACKEND_URL` | Dual-run only → remove/empty after rewrite removal |
| `NEXT_PUBLIC_API_URL` | Keep empty for same-origin |
| `ADMIN_*` | Seed/tests only — not required for runtime serving |

### HTTPS cookies

| Check | Status |
|-------|--------|
| `SECURE_COOKIES=true` Set-Cookie shape | **PASS** in unit/HTTP tests (8A) |
| Live HTTPS preview proof | **BLOCKED** (no Vercel preview) |

### Rollback (unchanged intent — `docs/MIGRATION_ROLLBACK.md`)

1. Keep Render/Express up.  
2. Keep rewrite to `BACKEND_URL` for unshadowed paths.  
3. To force Express-only API: remove/rename `frontend/src/app/api` and redeploy frontend.  
4. Never `prisma migrate reset`.  
5. `RateLimitBucket` additive; optional until approved.  
6. Socket.IO on Express optional; frontend polling does not require it.

---

## 6. Exact remaining tasks (ordered)

1. **Remove or redesign the `/api` rewrite** so dynamic Next Route Handlers (`admin`, `legal/[page]`, `products/[id]`, …) are hit; re-verify admin + legal API with Express stopped.  
2. **Replace SSR `catalogOrigins` Express fallbacks** with Next-local data loading (or `BACKEND_URL`→self only during transition); ensure no silent file-catalog ordering disable in production.  
3. **Fix `/menu` SSR crash** (`useCart.persist.hasHydrated` when `persist` undefined — `CartCatalogSync` / cart SSR).  
4. **`vercel login` + temporary preview deploy**; set preview env (`DATABASE_URL`, `DIRECT_URL`, `SECURE_COOKIES=true`, `DATA_DIR`); measure cold start.  
5. **Apply `RateLimitBucket` migration** on target DB after explicit approval (`docs/RATE_LIMIT_MIGRATION.md`).  
6. Prove **admin desks against Next handlers** (not Express) in browser.  
7. Finish gaps from 8C if required for GO: full **delivery** checkout UI, optional delivery-area reject in browser.  
8. Remove dead **Socket.IO client** (`realtime.ts`, dependency) after confirmation.  
9. Only then: cutover checklist (DNS/hosting), keep Express as rollback until stable — **not in this audit**.

---

## 7. Final GO / NO-GO

| Decision | **NO-GO** |
|----------|-----------|
| Why | Express still required for admin + dynamic APIs via rewrite; `/menu` SSR broken; Vercel auth/preview blocked; `RateLimitBucket` absent (fail-open); HTTPS cookie behavior unproven on Vercel. |
| What already looks good | Cash-only checkout path (8C browser + API); Next static catalog/auth/order routes + Neon; admin UI usable in dual-run; legal/home/offers/delivery SSR with Express down when `BACKEND_URL` points at Next; rollback doc clear. |

**STOP.** No production cutover, no Express/Render deletion, no migration application performed in this audit.
