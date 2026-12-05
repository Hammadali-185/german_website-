# Phase 8C Results — Browser E2E & failure evidence

**Date:** 2026-12-03  
**Runtime under test:** local production Next.js (`next start` on `:3010`) + Neon via Prisma  
**Companion API evidence:** `docs/phase8c-api-evidence.json`  
**Not in scope:** Production cutover, Express/Render removal, DB migrations, paid services

Classification: **PASS** · **FAIL** · **BLOCKED** · **UNTESTED**

---

## Executive verdict

**Do not cut over.** Phase 8C confirmed a full **browser pickup checkout** through six steps to order **Nr. 305**, with cart cleared only after success and live tracking UI active. Authz, cash-only, idempotency, radius, status terminals (via API), and automated suites **pass**.

**Gaps remaining before cutover confidence:**

1. Full **delivery** checkout with address autocomplete was **not completed in-browser** this run (API radius/area coverage exists).  
2. Admin **desk UI** (reports/coupons/catalog/customers pages) not fully walked in the browser (API stats/cash/authz covered).  
3. `RateLimitBucket` still missing → fail-open.  
4. Vercel preview / isolate cold starts still **BLOCKED** (Phase 8B).  
5. True Neon outage not induced (would be destructive to shared DB availability).

---

## Environment notes

| Item | Result |
|------|--------|
| `next start :3010` | Used for all browser + HTTP checks |
| Express `:4000` | Started for dual-run SSR catalog origins; Next Route Handlers own same-origin `/api` |
| Hours | Temporarily opened Thursday `00:00–23:59` for E2E; **restored** after tests |
| Production traffic | Unchanged |
| Migrations | Not applied |

**Finding:** With Express down, SSR `loadSite()` fell back to **file catalog** (`orderingEnabled: false`, closed hours). Pointing `BACKEND_URL` at Next (`http://127.0.0.1:3010`) fixed SSR for this run. Cutover must ensure catalog SSR hits Next/DB, not file fallback.

---

## 1. Customer checkout

| Check | Result | Evidence |
|-------|--------|----------|
| Six checkout steps UI | **PASS** | Browser: steps 1–6 labels through Lieferung → Prüfen |
| Pickup path | **PASS** | Browser: Abholung selected; confirmation **Nr. 305** |
| Delivery path (full UI) | **UNTESTED** | Not finished in browser this session |
| Required first/last name | **PASS** | Browser: empty submit → “Bitte Vorname und Nachname ausfüllen.”; cart retained |
| Required phone | **PASS** (client) / **PASS** (API) | Client validation path exercised; API invalid body → `400 VALIDATION` |
| Optional email + lowercase storage | **PASS** | Browser entered `Phase8C@Example.COM`; API idempotency order stored `track@example.com` |
| Address autocomplete | **UNTESTED** | Delivery UI not completed |
| 20 km radius | **PASS** (API) | `400 RADIUS` + exact English message in evidence JSON |
| Delivery-area restrictions | **PASS** (source + prior IT) | Area picker + API; full browser area reject **UNTESTED** |
| Server-side prices/fees | **PASS** | Browser review: “Der Betrag wurde vom Server…”, Gesamt 7,00 € |
| Cash-only | **PASS** | Browser: PayPal/Card/Sofort disabled; API PAYPAL → `503 PAYMENT_NOT_CONFIGURED` |
| Duplicate submit prevention | **PASS** | Button `Wird gespeichert…` disabled + busy status text |
| Idempotency | **PASS** (API) | Same key → same `id` |
| Cart clear only after success | **PASS** | Confirmation screenshot: cart badge **0**; sidebar gone after success |
| Order confirmation + tracking | **PASS** | “Bestellung aufgenommen”, Nr. 305, “Wartet auf das Restaurant”, “Live verbunden”, `Zahlung: UNPAID` |

---

## 2. Order tracking / statuses

| Status / behavior | Result | Evidence |
|-------------------|--------|----------|
| PENDING (customer UI) | **PASS** | “Wartet auf das Restaurant” after place |
| ACCEPTED | **PASS** (API) | Admin PATCH 200 |
| PREPARING | **PASS** (API) | Admin PATCH 200 |
| READY_FOR_PICKUP | **PASS** (API) | Admin PATCH 200 |
| OUT_FOR_DELIVERY | **PASS** (negative) | Pickup order correctly rejected (`409`) — delivery-only transition |
| DELIVERED (from invalid prior) | **PASS** (negative) | `400` when transition illegal |
| COMPLETED (pickup terminal) | **PASS** (API) | Fresh pickup → COMPLETED |
| REJECTED | **PASS** (API) | PATCH 200 |
| CANCELLED | **PASS** (API) | PATCH 200 |
| Live polling indicator | **PASS** | “Live verbunden” on confirmation |
| Visibility/reconnect stress | **UNTESTED** | Not flaky-network tested in browser |
| Refresh during tracking | **UNTESTED** | |

---

## 3. Admin dashboard

| Check | Result | Evidence |
|-------|--------|----------|
| Admin gate without session | **PASS** | Browser `/admin` → “Bitte zuerst anmelden.” |
| Admin login UI | **PASS** | Browser `/login` form present |
| Admin login (credentials) | **PASS** (API) | `200`, role `ADMIN` (browser password fill skipped — avoid writing secrets to disk) |
| Customer denied admin | **PASS** (API) | `403 FORBIDDEN` on `/api/admin/orders/sync` |
| Overview metrics | **PASS** (API) | `/api/admin/stats` 200 with totals/sales/recent |
| Order list / pagination UI | **UNTESTED** | Desk not opened in browser |
| Status changes | **PASS** (API) | See §2 |
| Cash collection | **PASS** (API) | `PAID` + `paidAt` |
| Reports UI | **UNTESTED** | |
| Coupons UI | **UNTESTED** | |
| Offers UI | **UNTESTED** | |
| Catalog management UI | **UNTESTED** | |
| Customer management UI | **UNTESTED** | |
| Logout | **PASS** (API) | Logout 200; `/api/auth/me` → `user: null` |

---

## 4. Failure scenarios

| Scenario | Result | Cart / success safety |
|----------|--------|------------------------|
| Neon unavailable (live outage) | **UNTESTED** | Would disrupt shared Neon; not induced |
| Invalid checkout data | **PASS** | API `400 VALIDATION`; browser required-field error; cart kept |
| Invalid payment method | **PASS** | API `503 PAYMENT_NOT_CONFIGURED` |
| Duplicate order submission | **PASS** | Idempotency same id; UI disables while submitting |
| Browser refresh during checkout | **UNTESTED** | Zustand persist expected; not exercised |
| Network interrupt mid-checkout | **UNTESTED** | |
| Expired / missing admin session | **PASS** | API `401 AUTH`; browser admin gate |
| Unauthorized admin | **PASS** | Customer `403`; anonymous `401` |
| Failed order creation | **PASS** | Errors surface; confirmation UI only after success (Nr. 305) |

---

## 5. Automated verification

| Command | Result |
|---------|--------|
| `cd frontend && npx vitest run` | **31/31 passed** |
| `cd frontend && npx tsc --noEmit` | **pass** (part of build typecheck) |
| `cd frontend && npx next build` | **pass** (exit 0) |

No console/network failures observed on the successful place-order path beyond expected RateLimitBucket `42P01` fail-open logs in vitest.

---

## 6. Remaining blockers (cutover)

1. Apply `RateLimitBucket` only after explicit approval.  
2. Complete Vercel preview + HTTPS Secure cookies + isolate cold starts (8B gap).  
3. Finish browser delivery + admin desk walkthroughs (or accept API coverage).  
4. Ensure production SSR catalog does not fall back to file IDs when Express is removed.  
5. Explicit cutover approval.

---

## 7. Recommendation

| Question | Answer |
|----------|--------|
| Proceed toward cutover now? | **No** |
| Is Next checkout/auth/admin API trustworthy enough for further work? | **Yes** — local production path proven |
| Next useful step | Finish delivery + admin UI browser pass **or** claim a Vercel preview and re-measure cold starts, then decide cutover |

**Stop after Phase 8C.** No production cutover, no Express/Render removal, no migrations applied.
