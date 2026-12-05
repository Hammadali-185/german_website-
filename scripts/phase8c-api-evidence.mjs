/**
 * Phase 8C API-backed evidence (failures, tracking statuses, admin authz).
 * Does not delete existing production rows; creates ephemeral test orders only.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const text = readFileSync("backend/.env", "utf8");
for (const line of text.split(/\r?\n/)) {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m && process.env[m[1].trim()] === undefined) process.env[m[1].trim()] = m[2].trim();
}

const base = (process.env.PHASE8C_BASE || "http://127.0.0.1:3010").replace(/\/$/, "");
const prisma = new PrismaClient();
const out = { base, startedAt: new Date().toISOString(), checks: {}, errors: [] };

function jarFrom(setCookies, jar = new Map()) {
  for (const line of setCookies) {
    const [pair] = line.split(";");
    const eq = pair.indexOf("=");
    if (eq < 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!value) jar.delete(name);
    else jar.set(name, value);
  }
  return jar;
}

async function req(method, path, { jar, body, csrf } = {}) {
  const headers = new Headers();
  if (jar?.size) headers.set("cookie", [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; "));
  if (csrf) headers.set("x-csrf-token", csrf);
  if (body !== undefined) headers.set("content-type", "application/json");
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  if (jar) jarFrom(setCookies, jar);
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, setCookies };
}

async function csrf(jar) {
  const res = await req("GET", "/api/auth/csrf", { jar });
  return jar.get("pb_csrf") || res.json.csrfToken;
}

try {
  const restaurant = await prisma.restaurant.findFirst();
  const area = await prisma.deliveryArea.findFirst({ where: { active: true, postalCode: "76684" } });
  const variant = await prisma.productVariant.findFirst({
    where: { product: { available: true }, choiceGroups: { none: { required: true } } },
    orderBy: { priceCents: "desc" },
  });
  const item = {
    productId: variant.productId,
    variantId: variant.id,
    quantity: Math.min(50, Math.max(1, Math.ceil((area.minimumOrderCents + 100) / variant.priceCents))),
    choiceOptionIds: [],
    extraIds: [],
  };

  // Invalid payment
  {
    const jar = new Map();
    const token = await csrf(jar);
    const res = await req("POST", "/api/orders", {
      jar,
      csrf: token,
      body: {
        fulfillment: "PICKUP",
        idempotencyKey: `phase8c-badpay-${Date.now()}`,
        customer: { firstName: "A", lastName: "B", email: "", phone: "07253111111" },
        address: { street: "", postalCode: "", city: "" },
        notes: "",
        paymentMethod: "PAYPAL",
        items: [item],
      },
    });
    out.checks.invalidPayment = { status: res.status, code: res.json.code };
  }

  // Invalid checkout (missing phone)
  {
    const jar = new Map();
    const token = await csrf(jar);
    const res = await req("POST", "/api/orders", {
      jar,
      csrf: token,
      body: {
        fulfillment: "PICKUP",
        idempotencyKey: `phase8c-badbody-${Date.now()}`,
        customer: { firstName: "A", lastName: "B", email: "x", phone: "" },
        address: { street: "", postalCode: "", city: "" },
        notes: "",
        paymentMethod: "CASH",
        items: [item],
      },
    });
    out.checks.invalidCheckout = { status: res.status, code: res.json.code };
  }

  // Create + idempotency
  const key = `phase8c-idem-${Date.now()}`;
  const jar = new Map();
  let token = await csrf(jar);
  const first = await req("POST", "/api/orders", {
    jar,
    csrf: token,
    body: {
      fulfillment: "PICKUP",
      idempotencyKey: key,
      customer: { firstName: "Phase", lastName: "Track", email: "Track@Example.COM", phone: "07253999999" },
      address: { street: "", postalCode: "", city: "" },
      notes: "",
      paymentMethod: "CASH",
      items: [item],
    },
  });
  token = await csrf(jar);
  const second = await req("POST", "/api/orders", {
    jar,
    csrf: token,
    body: {
      fulfillment: "PICKUP",
      idempotencyKey: key,
      customer: { firstName: "Phase", lastName: "Track", email: "Track@Example.COM", phone: "07253999999" },
      address: { street: "", postalCode: "", city: "" },
      notes: "",
      paymentMethod: "CASH",
      items: [item],
    },
  });
  out.checks.idempotency = {
    firstStatus: first.status,
    secondStatus: second.status,
    sameId: first.json?.id && first.json.id === second.json.id,
    emailLowercased: first.json?.customerEmail === "track@example.com",
    trackingToken: Boolean(first.json?.trackingToken),
    orderId: first.json?.id,
    trackingTokenValue: first.json?.trackingToken,
  };

  // Radius rejection
  {
    const rJar = new Map();
    const rToken = await csrf(rJar);
    const res = await req("POST", "/api/orders", {
      jar: rJar,
      csrf: rToken,
      body: {
        fulfillment: "DELIVERY",
        idempotencyKey: `phase8c-radius-${Date.now()}`,
        customer: { firstName: "Far", lastName: "Away", email: "", phone: "07253111111" },
        address: {
          street: "Far",
          postalCode: area.postalCode,
          city: "Östringen",
          latitude: restaurant.latitude + 5,
          longitude: restaurant.longitude + 5,
        },
        notes: "",
        paymentMethod: "CASH",
        items: [item],
        deliveryAreaId: area.id,
        postalCode: area.postalCode,
      },
    });
    out.checks.radiusReject = { status: res.status, code: res.json.code, message: res.json.error };
  }

  // Admin vs customer authz
  const adminJar = new Map();
  await csrf(adminJar);
  const login = await req("POST", "/api/auth/login", {
    jar: adminJar,
    csrf: adminJar.get("pb_csrf"),
    body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
  });
  out.checks.adminLogin = { status: login.status, role: (await req("GET", "/api/auth/me", { jar: adminJar })).json?.user?.role };

  const custJar = new Map();
  await csrf(custJar);
  const email = `phase8c-cust-${Date.now()}@example.com`;
  await req("POST", "/api/auth/register", {
    jar: custJar,
    csrf: custJar.get("pb_csrf"),
    body: { email, password: "Phase8cPass123!", firstName: "Cust", lastName: "User", phone: "07253111111" },
  });
  const denied = await req("GET", "/api/admin/orders/sync", { jar: custJar });
  out.checks.customerDeniedAdmin = { status: denied.status, code: denied.json.code };

  // Status transitions + track sync
  const orderId = first.json.id;
  const tracking = first.json.trackingToken;
  const statuses = ["ACCEPTED", "PREPARING", "READY_FOR_PICKUP", "OUT_FOR_DELIVERY", "DELIVERED"];
  const statusResults = [];
  for (const status of statuses) {
    await csrf(adminJar);
    const patch = await req("PATCH", `/api/admin/orders/${orderId}`, {
      jar: adminJar,
      csrf: adminJar.get("pb_csrf"),
      body: { status },
    });
    const sync = await req("GET", `/api/orders/track/${tracking}/sync`, { jar: new Map() });
    statusResults.push({
      status,
      patch: patch.status,
      trackStatus: sync.json?.item?.status,
      changed: sync.json?.changed,
    });
  }
  out.checks.statusLifecycle = statusResults;

  // Cash collect on a fresh unpaid order
  const cashKey = `phase8c-cash-${Date.now()}`;
  await csrf(adminJar);
  const unpaid = await req("POST", "/api/orders", {
    jar: adminJar,
    csrf: adminJar.get("pb_csrf"),
    body: {
      fulfillment: "PICKUP",
      idempotencyKey: cashKey,
      customer: { firstName: "Cash", lastName: "Test", email: "", phone: "07253111111" },
      address: { street: "", postalCode: "", city: "" },
      notes: "",
      paymentMethod: "CASH",
      items: [item],
    },
  });
  await csrf(adminJar);
  const collect = await req("POST", `/api/admin/orders/${unpaid.json.id}/payment`, {
    jar: adminJar,
    csrf: adminJar.get("pb_csrf"),
    body: { collected: true },
  });
  out.checks.cashCollect = {
    createStatus: unpaid.status,
    collectStatus: collect.status,
    paymentStatus: collect.json?.payment?.status,
    paidAt: Boolean(collect.json?.payment?.paidAt),
  };

  // Admin stats + logout
  const stats = await req("GET", "/api/admin/stats", { jar: adminJar });
  out.checks.adminStats = { status: stats.status, keys: Object.keys(stats.json || {}) };
  await csrf(adminJar);
  const logout = await req("POST", "/api/auth/logout", { jar: adminJar, csrf: adminJar.get("pb_csrf"), body: {} });
  const meAfter = await req("GET", "/api/auth/me", { jar: adminJar });
  out.checks.logout = { status: logout.status, userAfter: meAfter.json?.user };

  // Expired/missing session on admin
  const bare = await req("GET", "/api/admin/orders/sync", { jar: new Map() });
  out.checks.unauthorizedAdmin = { status: bare.status, code: bare.json.code };

  // Health still next
  out.checks.health = await req("GET", "/api/health");
} catch (error) {
  out.errors.push(String(error?.message || error));
} finally {
  out.finishedAt = new Date().toISOString();
  writeFileSync("docs/phase8c-api-evidence.json", JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ checks: Object.keys(out.checks), errorCount: out.errors.length }, null, 2));
  await prisma.$disconnect();
}
