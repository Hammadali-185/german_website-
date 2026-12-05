# Pizza Blitz — Complete E2E Audit

**Date:** 2026-12-05  
**Production host:** `https://www.xn--pizzblitz-t1a.online`  
**Auditor runtime:** Composer (browser + production API + local Vitest)

---

## 1. Overall Result

### What was tested
- Production storefront UI: homepage, footer/legal pages, menu, cart, checkout flow
- Production order APIs: quote, create, tracking sync, payment-method restrictions
- Production admin auth and protected APIs
- Production admin order lifecycle with isolated QA-tagged orders
- Production customer tracking against the saved QA order
- Production dual-path realtime polling latency for new orders and status updates
- Production delivery-promise settings write/read/`promisedAt` behavior
- Responsive overflow smoke checks at 1920 / 1366 / 768 / 390 / 320
- Local focused regression tests covering checkout, cash-only enforcement, sync polling, product dialog defaults, and promise calculation

### What works
- Production Neon connectivity is healthy: `/api/health?db=1` returned `databaseReady=true`, `db=up`
- Production admin login works with the configured Vercel credentials after auth/env alignment
- Legal pages now resolve in production: `/impressum`, `/agb`, `/datenschutz`, `/allergene`
- Storefront quote flow correctly enforces pickup totals, area checks, and the exact 20 km radius rejection message
- Cash-only policy works in UI and API; unsupported online payment methods are rejected server-side
- Production QA orders persist in Neon with items, totals, payment row, status history, tracking token, and idempotency key
- Production admin order transitions work for QA orders: `PENDING -> ACCEPTED -> PREPARING -> READY_FOR_PICKUP -> COMPLETED`
- Invalid production transition is rejected: `COMPLETED -> PENDING` returned `409 STATUS`
- Production cash collection works: payment became `PAID` and `paidAt` persisted
- Production customer tracking sync endpoint reflects saved state changes for the tracked order
- Admin sync detected new QA order `PB-0006` in about `3060ms` without a full page refresh
- Customer tracking reflected `ACCEPTED` in about `3023ms`
- Temporary preparation-minutes settings correctly produced a `promisedAt` value; production settings were restored afterward
- Checkout shows a clear closed-restaurant warning outside opening hours and the server rejects closed-hour quotes with `409 CLOSED`

### What still does not fully work or remains incomplete
- The admin surface contains several intentionally unimplemented placeholder sections marked `Folgt`; they are not functional features yet
- First production order/quote after idle can still be slower than the 2–3s target (`~4.3s` quote once; `~9.6s` create once during the dual-session QA run)
- Preparation time and extra minutes per kilometre remain empty in the restored production settings by owner choice, so normal orders still get `promisedAt = null` until saved permanently

### What could not be fully tested
- A non-QA “real kitchen” production order was intentionally avoided
- Safe end-to-end verification for external customer notifications was not performed
- A disabled-coupon quote could not be isolated earlier because the restaurant closed and returned `409 CLOSED` first
- Outside published hours, further live customer place-order UI clicks remain blocked by design (`409 CLOSED`)

---

## 2. Customer Website

| Area | Result | Notes |
|------|--------|-------|
| Homepage hero / CTAs | PASS | Primary navigation and ordering links resolve |
| Logo / home navigation | PASS | Returns to `/` |
| Phone / contact links | PASS | `tel:` links present |
| Category navigation | PASS | Menu/category links scroll or route correctly |
| Featured products / offers | PASS | Cards and prices render |
| Opening hours / about | PASS | Restaurant information rendered |
| Delivery copy | PASS | 20 km delivery policy visible |
| Footer legal pages | FIXED | Production pages were failing before; now return `200` |
| Social / external links | PASS | External link present |
| Menu search / category filtering | PASS | Basic browsing works |
| Product detail / variant selection | PASS | Product dialog opens and variant pricing displays |
| Required choice handling | FIXED | Required-choice UX and visibility improved |
| Cart add / remove / quantity | PASS | Quantity changes and totals behave correctly |
| Cart persistence | PASS | Cart survives navigation during session |
| Empty-cart state | PARTIAL | Basic empty state present; not exhaustively retested after all flows |

---

## 3. Checkout

Production checkout was exercised using a controlled QA flow.

| Step | Result |
|------|--------|
| 1 Lieferung | PASS — Delivery/Pickup toggle works |
| 2 Kontakt | PASS — Names required, invalid email rejected, phone required |
| 3 Adresse | PASS — Pickup uses restaurant address; delivery validation exercised via API |
| 4 Hinweise | PASS — Notes accept German/special characters |
| 5 Zahlung | PASS — Cash allowed; unsupported methods unavailable/rejected |
| 6 Prüfen | PASS — Server quote matched expected subtotal/fee/total |
| Place order | PASS (QA order path) — controlled QA-tagged production orders created and saved |

### Production order evidence
- QA order `PB-0004` created in production as pickup/cash with total `600`
- QA order `PB-0005` created in production as pickup/cash with total `600`
- Tracking token for `PB-0005` was used to verify customer tracking sync after admin status updates

### Production API corroboration
- `POST /api/orders/quote` for pickup returned `subtotalCents: 600`, `deliveryFeeCents: 0`, `totalCents: 600`
- Delivery quote outside service radius returned `400 RADIUS` with exact message: `Sorry, we currently deliver only within 20 km of our shop.`
- Unsupported payment submission (`PAYPAL`) was rejected server-side
- QA idempotency key prefix `pb-qa-` was stored to isolate audit traffic

---

## 4. Database

| Check | Result |
|-------|--------|
| Production Neon connectivity | PASS |
| QA production order persistence | PASS |
| Items / totals / foreign relations | PASS for QA orders inspected |
| Initial order status | PASS — `PENDING` on creation |
| Initial payment status | PASS — `UNPAID` on creation |
| Cash collection persistence | PASS — `PAID` + `paidAt` saved |
| Idempotency key storage | PASS |
| Duplicate order prevention | PASS in targeted QA usage / idempotent path checks |

### Production QA orders verified
- `PB-0004` / `PB-0005`: earlier audit lifecycle and cash-collection evidence
- `PB-0006` (`cmx9lrta00001ny02y1ztw96s`): dual-session polling + promise test
  - create `201` in `9613ms`
  - initial status `PENDING`, payment `UNPAID`, later cash `PAID`
  - `promisedAt` set to create-time + 20 minutes while temporary settings were active
  - idempotent replay returned the same order id
  - Saturday hours (`12:00–23:59`) and blank promise settings were restored after the test

Architecture note: production uses Next.js on Vercel with Neon PostgreSQL. Local `localhost:5432` is a separate environment and was not treated as production evidence. The original menu/legal import source is `https://www.pizzablitz.online`.

---

## 5. Admin Panel

### Authentication / authorization
| Check | Result |
|-------|--------|
| `/admin` without session | PASS |
| Protected admin API without session | PASS — 401/403 behavior observed |
| Production admin login | FIXED / PASS |
| Logout / refresh persistence | PARTIAL — authenticated session remained functional during testing; full expiry-cycle not exhaustively tested |

### Orders management
| Check | Result |
|-------|--------|
| Production orders list sees QA order | PASS |
| Production status transition `PENDING -> ACCEPTED` | PASS |
| Production status transition `ACCEPTED -> PREPARING` | PASS |
| Production status transition `PREPARING -> READY_FOR_PICKUP` | PASS |
| Production status transition `READY_FOR_PICKUP -> COMPLETED` | PASS |
| Invalid transition rejection | PASS — `409 STATUS` |
| Production cash collection | PASS |
| Refresh persistence | PASS via subsequent API reads |

### Other admin areas
- `adminNav` shows multiple sections as placeholders with `ready: false`; these should be treated as not implemented, not failing regressions:
  - `catalog-options`
  - `catalog-info`
  - `catalog-welcome`
  - `sales-returns`
  - `customer-groups`
  - `customer-ip`
  - `gift-cards`
  - `extensions-feeds`
  - `system-banner`
  - `system-users`
  - `system-roles`
  - `system-logs`
  - `system-backup`

### Catalog, coupons, reports, and settings

These were exercised on the live admin session against production Neon. Temporary QA catalog and coupon rows were removed after the checks.

| Check | Result |
|-------|--------|
| Products list | PASS — admin UI and API returned the live catalog, including Hamburger at `600` cents |
| Product create / hide / delete | PASS — temporary `PBQA Produkt` was created, marked unavailable, then deleted |
| Category create / delete | PASS — temporary `PBQA Kategorie` was created and deleted after its product was removed |
| Variants / extras lists | PASS — `418` variants and `43` extras readable |
| Invalid variant price | PASS — negative price returned `400 VALIDATION` and did not change the row |
| Coupon create | PASS |
| Percent discount | PASS — `10%` of `1200` cents discounted `120`; delivery fee stayed `0`; total `1080` |
| Fixed discount | PASS — `200` cents off a `600` cent pickup total produced `400` |
| Minimum order | PASS — below-minimum quote returned `400 COUPON_MINIMUM` |
| Expired coupon | PASS — returned `400 COUPON_EXPIRED` |
| Invalid coupon | PARTIAL — later quote returned `409 CLOSED` because the restaurant had closed |
| Disabled coupon | PARTIAL — same closed-restaurant response, so the disabled state was not isolated |
| Coupon delete | PASS — temporary coupon removed; search count returned `0` |
| Reports API | PASS |
| Reports CSV | PASS — `200`, `text/csv`, header `Bericht, Pizza Blitz` |
| Dashboard today | PASS — `0,00 €` on 5 Dec 2026 Berlin, after the real orders from 4 Dec rolled out of the day |
| Dashboard last 7 days | PASS — `50,00 €` sales, `0,00 €` collected, `50,00 €` unpaid, `2` counted orders |
| QA exclusion | PASS — `PB-0004` and `PB-0005` stay in the order desk but are absent from stats, recent orders, and 7-day revenue |
| Settings read | PASS — pickup minimum `0`, preparation minutes empty, minutes per km empty |
| Settings invalid values | PASS — negative pickup minimum, negative preparation time, and oversized minutes per km returned `400 VALIDATION` |
| Settings save of current values | PASS — `200`, with no business values changed |
| Invalid opening hours | PASS — `99:99` returned `400 VALIDATION` |
| Invalid delivery area | PASS — negative minimum returned `400 VALIDATION` |
| Customers | PASS — list endpoint returned the existing customer records |
| Contact messages | PASS — empty list, no error |
| System status | PASS — extensions and connection status returned |

---

## 6. Real-Time Functionality

| Item | Finding |
|------|---------|
| Production realtime architecture | Polling, not Socket.IO |
| Admin polling interval | `2500ms` visible, `20000ms` hidden |
| Customer tracking polling interval | `5000ms` visible, `20000ms` hidden |
| Sync overlap protection | Present via abortable polling client |
| Admin sync auth | Protected by admin session |
| Customer tracking sync | PASS for QA orders `PB-0005` and `PB-0006` |
| Status visibility after admin changes | PASS via production tracking sync endpoint |
| Admin new-order detection latency | PASS — `PB-0006` detected in ~`3060ms` on first sync poll |
| Customer status update latency | PASS — `ACCEPTED` visible via tracking sync in ~`3023ms` |
| Idempotent create | PASS — replay returned the same `PB-0006` id |
| Polling fallback | Confirmed in code and exercised against production endpoints |

### Verified production lifecycle
1. QA order created in production (`PB-0006` during dual-session run)
2. Admin sync detected the new order without a full page refresh
3. Admin accepted / prepared / ready / completed the order
4. Cash collection marked payment paid
5. Customer tracking sync reflected the saved order state

Measured dual-session latencies: admin detect ~3.1s, customer status ~3.0s.

---

## 7. Bugs Found

### BUG-1 — Production admin login not aligned with configured env credentials (CRITICAL)
- **Description:** The supplied production admin credentials did not reliably authenticate against the production DB state.
- **Root cause:** Environment/config lookup and DB admin provisioning were not consistently aligned for Vercel runtime values.
- **Files changed:** `frontend/src/server/config/env.ts`, `frontend/src/server/services/authentication/auth.service.ts`, `frontend/src/server/services/authentication/ensure-admin.ts`, `frontend/scripts/ensure-admin-from-env.mjs`
- **Fix implemented:** Added environment alias fallback and production-safe admin self-sync path so the configured Vercel credentials can align with the DB user without changing the owner’s chosen email/password values.
- **Retest result:** PASS — production admin login now works.

### BUG-2 — Legal pages missing in production (HIGH)
- **Description:** Legal routes rendered incorrectly because the runtime could not find the content file after deployment.
- **Root cause:** The deployment did not reliably provide `data/legal-information.json` at the path the service expected.
- **Files changed:** `frontend/src/server/services/restaurant/legal.service.ts`, `frontend/data/legal-information.json`
- **Fix implemented:** Added bundled legal data and multi-path lookup.
- **Retest result:** PASS — `/impressum`, `/agb`, `/datenschutz`, `/allergene` return `200`.

### BUG-3 — Required-choice product dialog could feel like a dead button (HIGH)
- **Description:** Products with required option groups could appear to ignore “add to cart” because the error feedback was too easy to miss.
- **Root cause:** Required choices started unset and the toast could be obscured by the dialog/sheet stack.
- **Files changed:** `frontend/src/components/products/ProductDialog.tsx`, `frontend/src/components/layout/Providers.tsx`
- **Fix implemented:** Improved defaults/visibility for required-choice feedback.
- **Retest result:** PASS in focused regression test and manual retest.

### BUG-4 — Mobile cart dock could interfere with footer interactions (MEDIUM)
- **Description:** The fixed cart dock could cover low viewport content on mobile.
- **Root cause:** Reserved bottom padding was too small for some viewport/layout combinations.
- **File changed:** `frontend/src/components/layout/SiteHeader.tsx`
- **Fix implemented:** Increased reserved body padding when dock is visible.
- **Retest result:** PASS for checked mobile widths — `/` and `/menu` at `390`/`320` had no page-level horizontal overflow; body padding reserved `104px` under the cart dock.

### QA / reporting hardening
- **Description:** Audit-created production QA orders should not pollute business dashboards and reports.
- **Files changed:** `frontend/src/server/services/orders/qa-order.ts`, `frontend/src/server/services/orders/orders.service.ts`, `frontend/src/server/services/admin/admin-http.ts`, `frontend/src/server/services/admin/analytics.service.ts`, `frontend/src/server/services/admin/reports.service.ts`
- **Fix implemented:** Added QA tagging and exclusion logic for analytics/reporting-sensitive paths.
- **Retest result:** PASS — QA orders were distinguishable and not treated as normal business KPI traffic.

---

## 8. Performance

| Metric | Value |
|--------|-------|
| Production homepage request | ~1.06 s |
| Production `/menu` | ~1.02 s |
| Production `/checkout` | ~0.57 s |
| Production `/api/products` | ~1.81 s |
| Production DB health | ~0.86 s |
| Production pickup quote (measured once cold/warm) | ~4.27 s |
| Production QA order create (`PB-0006`) | ~9.61 s |
| Admin sync detect new order | ~3.06 s |
| Customer tracking status update | ~3.02 s |
| Production admin/order state updates | sub-second to low-seconds during API exercise |

Primary remaining performance concern: cold/warm serverless + Neon latency. Order create during the dual-session QA run was ~9.6s, which is above the 2–3s target and should be profiled next.

---

## 9. Security

| Check | Result |
|-------|--------|
| CSRF enforced on auth flows | PASS — login without CSRF returned `403 CSRF` |
| Wrong admin login rejected | PASS |
| Protected admin APIs without session | PASS — `/api/admin/orders` returned `401 AUTH` |
| Unsupported payment method rejected server-side | PASS |
| Customer tracking requires valid token | PASS |
| Invalid status transition blocked | PASS |
| Closed-hours order protection | PASS — checkout warns and API returns `409 CLOSED` |
| Secrets exposed in report/logs | PASS — none exposed |

Harmless validation/security probes were used; no destructive or customer-impacting attack simulation was performed.

---

## 10. Remaining Issues

1. Order-create cold latency (~9.6s once) should be profiled and reduced if the target is consistently under 2–3 seconds.
2. Some admin sections are placeholders by design and remain non-functional until implemented.
3. Preparation time and additional minutes per kilometre are still blank in restored production settings, so normal orders still get `promisedAt = null` until the owner saves permanent values.
4. QA orders `PB-0004`, `PB-0005`, and `PB-0006` remain in the production order desk. They are excluded from dashboard and report totals.
5. Network disconnect/reconnect failure injection was not physically simulated; polling behavior was verified through live sync endpoints and measured latency instead.

---

## 11. Files Changed

| File | Change |
|------|--------|
| `frontend/src/server/config/env.ts` | Added production-safe env alias fallback |
| `frontend/src/server/services/authentication/auth.service.ts` | Auth alignment for configured admin credentials |
| `frontend/src/server/services/authentication/ensure-admin.ts` | Production admin self-sync/provisioning helper |
| `frontend/scripts/ensure-admin-from-env.mjs` | Env-driven admin sync script |
| `frontend/src/server/services/restaurant/legal.service.ts` | Resilient legal-content lookup |
| `frontend/data/legal-information.json` | Bundled legal-content source |
| `frontend/src/components/products/ProductDialog.tsx` | Required-choice UX improvements |
| `frontend/src/components/layout/Providers.tsx` | Toast visibility fix |
| `frontend/src/components/layout/SiteHeader.tsx` | Mobile cart-dock spacing fix |
| `frontend/src/components/products/__tests__/product-dialog-defaults.test.ts` | Regression coverage |
| `frontend/src/server/services/orders/qa-order.ts` | QA-order tagging helpers |
| `frontend/src/server/services/orders/orders.service.ts` | QA-safe order handling updates |
| `frontend/src/server/services/admin/admin-http.ts` | Admin support for QA-aware order handling |
| `frontend/src/server/services/admin/analytics.service.ts` | Exclude QA orders from KPIs |
| `frontend/src/server/services/admin/reports.service.ts` | Exclude QA orders from reports |
| `frontend/src/server/services/orders/__tests__/promise.test.ts` | Regression coverage for `promisedAt` calculation |
| `docs/COMPLETE_E2E_AUDIT.md` | Updated production audit report |

---

## 12. Final Test Results

| Suite / area | Passed | Failed | Blocked |
|--------------|--------|--------|---------|
| Focused Vitest suite | 18 | 0 | 0 |
| Production storefront/manual API checks | 20+ | 0 | 0 |
| Production admin auth + order lifecycle | 10+ | 0 | 0 |
| Production dual-session polling / tracking latency | 6 | 0 | 0 |
| Production admin catalog, coupons, reports, settings | 24 | 0 | 2 coupon checks blocked by closed hours |
| Responsive overflow smoke (`1920/1366/768/390/320`) | 5 | 0 | 0 |

### Final success criteria status
| Criterion | Status |
|-----------|--------|
| Customer can browse menu, add products, and complete checkout | PASS for tested flows (outside hours blocked by design) |
| Order is correctly saved in PostgreSQL | PASS for QA production orders |
| Admin receives and manages orders | PASS — including ~3s polling detection for `PB-0006` |
| Cash collection persists | PASS |
| Customer receives status updates | PASS — ~3s tracking sync latency measured |
| Dashboard statistics and reports remain accurate | PASS for the checked production ranges; QA orders are excluded |
| No critical bugs remain in tested order lifecycle path | PASS for audited QA path |

---

*No commit or push was made. No production secrets were exposed.*
