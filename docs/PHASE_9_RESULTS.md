# Phase 9 Results — Express Independence

**Date:** 2026-12-03  
**Scope:** Make Next.js + Neon fully independent of Express locally (architecture), without production cutover.  
**Constraints honored:** No Express/Render deletion · no production traffic change · no DB migrations · cash-only preserved.

**Related:** `docs/FINAL_MIGRATION_READINESS.md` · `docs/MIGRATION_ROLLBACK.md` · `docs/PHASE_8A_RESULTS.md` · `docs/PHASE_8B_RESULTS.md` · `docs/PHASE_8C_RESULTS.md`

---

## Executive verdict

**Phase 9 objectives met locally.** With Express stopped and `EXPRESS_API_FALLBACK=false`, Next serves storefront SSR, dynamic APIs (admin/legal/product detail), checkout/auth surfaces, and admin desks against Neon. No `Failed to proxy …:4000` hits were recorded during verification.

This is **not** production cutover. Vercel login/preview, `RateLimitBucket` apply, and HTTPS cookie proof on Vercel remain open (from Phase 8 / readiness audit).

---

## 1. API routing changes

### Problem

`next.config.ts` used a default (afterFiles) rewrite of `/api/:path*` → Express. Next **afterFiles** rewrites run **before dynamic App Router segments**, so handlers such as `/api/admin/[...path]`, `/api/legal/[page]`, and `/api/products/[id]` were proxied to Express even though Route Handlers existed.

### Fix

| Change | Detail |
|--------|--------|
| Rewrite mode | Switched to **`fallback`** rewrites only (dynamic Route Handlers win) |
| Kill switch | `EXPRESS_API_FALLBACK=false` (or empty `BACKEND_URL`) → **no** Express rewrite |
| Dual-run | `EXPRESS_API_FALLBACK=true` + `BACKEND_URL=<express>` → unmatched `/api/*` only |
| Helpers | `expressFallbackOrigin()` in `frontend/src/lib/public-url.ts` (no invented `:4000` when disabled) |

Measured build manifest: `afterFiles=0`, `fallback=0` with fallback disabled.

### Endpoint inventory (summary)

| Area | Next Route Handlers | Express (kept for rollback) | Phase 9 path |
|------|---------------------|-----------------------------|--------------|
| Health | `/api/health` | `/api/health` | Next |
| Auth | csrf/login/logout/me/register | same | Next |
| Catalog | categories, products, products/[id], offers | same | Next |
| Restaurant | restaurant, restaurant/hours, legal/[page] | same | Next |
| Delivery | areas, check, suggest | same | Next |
| Orders | quote/create/track/sync/my-orders/… | same | Next |
| Payments | methods (cash-only) | same | Next |
| Admin | `/api/admin/[...path]` + `orders/sync` | `/api/admin/*` | **Next** (was Express via rewrite) |
| Realtime ticket | — | Express Socket ticket | Unused (polling) |

Safe dual-run: keep Express on Render; enable fallback rewrite only if a path is still missing on Next. Local independence: `EXPRESS_API_FALLBACK=false`.

---

## 2. Express dependency inventory (after Phase 9)

| Dependency | Status |
|------------|--------|
| afterFiles `/api` rewrite | **Removed** (replaced by optional fallback) |
| SSR `catalogOrigins` → Express/`file-*` | **Removed** |
| Admin UI → Express proxy | **Removed** when fallback off |
| `BACKEND_URL` | Optional dual-run only |
| Express process / Render | **Kept** (not deleted) |
| Socket.IO client module | Still unused; removal optional later |
| `RateLimitBucket` table | Still missing (fail-open) — not Express |

---

## 3. SSR catalog independence

`frontend/src/lib/catalog.ts` now loads via Prisma services:

- `getRestaurant`, `listCategories`, `listProducts({ full: true })`
- `listDeliveryAreas`
- `getLegal` (DATA_DIR JSON — same as API)

Rules implemented:

- No hardcoded Express localhost fallbacks
- No production `file-*` catalog fallback
- Failures surface as `CatalogUnavailableError` + `app/error.tsx` UI

---

## 4. `/menu` SSR fix

**Cause:** `CartCatalogSync` called `useCart.persist.hasHydrated()` in a `useState` initializer during SSR when persist API was undefined.

**Fix:** `frontend/src/lib/cart-persist.ts` — SSR-safe helpers; always start hydrated=`false` on server/client first paint; hydrate in `useEffect`. Applied in `CartCatalogSync`, `SiteHeader`, `CheckoutFlow`.

**Result:** `/menu` and `/menu/pizza` return **200** with DB IDs (Express off). Browser `/menu` renders Speisekarte.

---

## 5. Admin verification (browser, Express stopped)

| Desk / action | Result | Evidence |
|---------------|--------|----------|
| Dashboard stats | **PASS** | Metrics + open orders; Live verbunden; no “fehlgeschlagen” |
| Reports | **PASS** | Browser desk loads Umsatz/CSV controls |
| Coupons | **PASS** | Browser Aktionsgutscheine form/list |
| Offers | **PASS** | Browser Angebotsprodukte desk |
| Products / catalog | **PASS** | Browser list with Bearbeiten / Produkt anlegen |
| Customers | **PASS** | Browser customer table |
| Orders list | **PASS** | Browser “10 Einträge” |
| Order status update | **PASS** | Browser: PB-0212 → ACCEPTED (event “Angenommen” timestamp) |
| Cash collection | **PASS** | Browser: PB-0211 `Zahlung Bar · Unbezahlt` → `Bezahlt · 3.12.2026, 07:49:42` |

Admin JSON also **200** on Next for analytics/reports/coupons/products/customers/orders/categories with Express down (supporting, not a substitute for browser rows above).

---

## 6. Express-off test matrix

**Setup:** Express `:4000` down · `next start -p 3010` · `EXPRESS_API_FALLBACK=false` · Neon.

| Surface | Result |
|---------|--------|
| `/` home | **PASS** 200 DB NO_FILE |
| `/menu`, `/menu/pizza` | **PASS** 200 DB NO_FILE |
| `/offers`, `/delivery`, `/about`, `/contact` | **PASS** |
| Legal pages | **PASS** |
| `/checkout`, `/login` | **PASS** |
| `/api/products/[id]`, `/api/legal/impressum` | **PASS** (previously Express-proxied) |
| `/api/admin/*` dynamic | **PASS** |
| Auth CSRF / login | **PASS** |
| Proxy to `:4000` during run | **0 hits** |

---

## 7. Tests

| Command | Result |
|---------|--------|
| `npx vitest run` | **41 passed** (11 files), including new `public-url`, `cart-persist`, `catalog-db` |
| `npx tsc --noEmit` | **PASS** |
| `npx next build` | **PASS** |

---

## 8. Remaining blockers (not Phase 9 scope)

1. Vercel logged out / no preview → cold start + HTTPS `SECURE_COOKIES` unproven on Vercel  
2. `RateLimitBucket` migration not applied (fail-open) — needs explicit approval  
3. Production cutover / DNS / Render retirement — **not done**  
4. Optional cleanup: remove unused `socket.io-client` / `lib/realtime.ts`  
5. Full delivery checkout browser path still thin (Phase 8C gap)

---

## 9. Files touched (high level)

- `frontend/next.config.ts` — fallback rewrite strategy  
- `frontend/src/lib/public-url.ts` — `expressFallbackOrigin`  
- `frontend/src/lib/catalog.ts` — DB-backed SSR  
- `frontend/src/lib/cart-persist.ts` + cart/header/checkout callers  
- `frontend/src/app/error.tsx` — catalog/unavailable UX  
- `frontend/.env.example`, `frontend/.env.local` (`EXPRESS_API_FALLBACK=false`)  
- `docs/MIGRATION_ROLLBACK.md` — dual-run instructions updated  
- Tests under `frontend/src/lib/__tests__/`

---

**STOP.** No production cutover, no Express/Render deletion, no migrations applied.
