/**
 * Phase 8B latency probe against a Next base URL (+ optional direct Neon ping).
 * Usage:
 *   node scripts/phase8b-perf.mjs --base http://127.0.0.1:3000 [--trials 5]
 *   PHASE8B_BASE=https://….vercel.app node scripts/phase8b-perf.mjs
 * Never prints secret values.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { PrismaClient } from "@prisma/client";

const SHORT_TO_DAY = {
  Sun: "SUNDAY",
  Mon: "MONDAY",
  Tue: "TUESDAY",
  Wed: "WEDNESDAY",
  Thu: "THURSDAY",
  Fri: "FRIDAY",
  Sat: "SATURDAY",
};

function berlinDay(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    weekday: "short",
  }).formatToParts(date);
  const weekday = parts.find((part) => part.type === "weekday")?.value;
  const day = SHORT_TO_DAY[weekday];
  if (!day) throw new Error(`Unknown Berlin weekday: ${weekday}`);
  return day;
}

function arg(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

function loadBackendEnv() {
  const file = path.resolve(process.cwd(), "backend/.env");
  const text = readFileSync(file, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([^#=]+)=(.*)$/);
    if (!match) continue;
    const key = match[1].trim();
    if (process.env[key] === undefined) process.env[key] = match[2].trim();
  }
}

function stats(samples) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const p95Index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return {
    n: sorted.length,
    min: sorted[0],
    median: Math.round(median),
    p95: sorted[p95Index],
    max: sorted[sorted.length - 1],
    samples: sorted,
  };
}

async function timed(fn) {
  const start = performance.now();
  const result = await fn();
  return { ms: Math.round(performance.now() - start), result };
}

function parseSetCookie(headers) {
  const raw = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
  if (raw.length) return raw;
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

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

function cookieHeader(jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function request(base, method, pathname, { jar, body, csrf } = {}) {
  const headers = new Headers();
  if (jar?.size) headers.set("cookie", cookieHeader(jar));
  if (csrf) headers.set("x-csrf-token", csrf);
  if (body !== undefined) headers.set("content-type", "application/json");
  const res = await fetch(`${base}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookies = parseSetCookie(res.headers);
  if (jar) jarFrom(setCookies, jar);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  return { status: res.status, json, setCookies, headers: res.headers };
}

loadBackendEnv();

const base = (arg("base", process.env.PHASE8B_BASE || "http://127.0.0.1:3010")).replace(/\/$/, "");
const trials = Number(arg("trials", "5"));
const mode = arg("mode", "full"); // full | neon-only | http-only
const outFile = arg("out", path.resolve("docs/phase8b-perf-raw.json"));

const prisma = new PrismaClient();
const report = {
  base,
  trials,
  startedAt: new Date().toISOString(),
  neon: {},
  http: {},
  functional: {},
  errors: [],
};

async function measureNeon(label) {
  const samples = [];
  for (let i = 0; i < trials; i++) {
    const { ms } = await timed(() => prisma.$queryRaw`SELECT 1`);
    samples.push(ms);
  }
  report.neon[label] = stats(samples);
  return report.neon[label];
}

async function ensureCatalog() {
  const restaurant = await prisma.restaurant.findFirst({ include: { hours: true } });
  if (!restaurant) throw new Error("Restaurant missing");
  const area = await prisma.deliveryArea.findFirst({ where: { active: true, postalCode: "76684" } });
  if (!area) throw new Error("Area missing");
  const variants = await prisma.productVariant.findMany({
    where: { product: { available: true } },
    include: { choiceGroups: true },
    orderBy: { priceCents: "desc" },
  });
  const variant = variants.find((entry) => entry.choiceGroups.every((group) => !group.required));
  if (!variant) throw new Error("No orderable variant");
  const quantity = Math.min(50, Math.max(1, Math.ceil((area.minimumOrderCents + 100) / variant.priceCents)));

  // Temporarily open today so checkout latency measures success path (restored by caller).
  const today = berlinDay();
  const hour = restaurant.hours.find((entry) => entry.day === today);
  let hourRestore;
  if (hour) {
    hourRestore = { id: hour.id, opens: hour.opens, closes: hour.closes, created: false };
    await prisma.openingHours.update({ where: { id: hour.id }, data: { opens: "00:00", closes: "23:59" } });
  } else {
    const created = await prisma.openingHours.create({
      data: { restaurantId: restaurant.id, day: today, label: today, opens: "00:00", closes: "23:59" },
    });
    hourRestore = { id: created.id, opens: "00:00", closes: "23:59", created: true };
  }
  await prisma.restaurant.update({ where: { id: restaurant.id }, data: { holidayMode: false } });

  return {
    restaurant,
    area,
    hourRestore,
    item: { productId: variant.productId, variantId: variant.id, quantity, choiceOptionIds: [], extraIds: [] },
  };
}

async function restoreHours(hourRestore) {
  if (!hourRestore?.id) return;
  if (hourRestore.created) {
    await prisma.openingHours.delete({ where: { id: hourRestore.id } }).catch(() => undefined);
    return;
  }
  await prisma.openingHours
    .update({ where: { id: hourRestore.id }, data: { opens: hourRestore.opens, closes: hourRestore.closes } })
    .catch(() => undefined);
}

async function measureHttp() {
  const catalog = await ensureCatalog();
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  const jar = new Map();
  let keys = [];
  let custEmail = "";

  try {
    const healthSamples = [];
    for (let i = 0; i < trials; i++) {
      const { ms, result } = await timed(() => request(base, "GET", "/api/health"));
      if (result.status === 200) healthSamples.push(ms);
      else report.errors.push({ step: "health", status: result.status, body: result.json });
    }
    report.http.health = stats(healthSamples);

    const csrfSamples = [];
    for (let i = 0; i < trials; i++) {
      const { ms, result } = await timed(() => request(base, "GET", "/api/auth/csrf", { jar }));
      if (result.status === 200) csrfSamples.push(ms);
      else report.errors.push({ step: "csrf", status: result.status });
    }
    report.http.csrf = stats(csrfSamples);
    report.functional.csrfTokenPresent = Boolean(jar.get("pb_csrf"));
    const csrfProbe = await request(base, "GET", "/api/auth/csrf", { jar });
    const secureLine = csrfProbe.setCookies.find((line) => line.startsWith("pb_csrf="));
    report.functional.csrfSetCookieSample = secureLine
      ? {
          hasSecure: /;\s*Secure/i.test(secureLine),
          hasHttpOnly: /;\s*HttpOnly/i.test(secureLine),
          hasSameSiteLax: /;\s*SameSite=Lax/i.test(secureLine),
        }
      : null;

    const bad = await request(base, "POST", "/api/auth/login", {
      jar,
      csrf: "bad",
      body: { email: adminEmail, password: adminPassword },
    });
    report.functional.csrfRejectStatus = bad.status;

    // Refresh CSRF after the intentional failure.
    await request(base, "GET", "/api/auth/csrf", { jar });

    const loginSamples = [];
    for (let i = 0; i < Math.min(trials, 3); i++) {
      await request(base, "GET", "/api/auth/csrf", { jar });
      const { ms, result } = await timed(() =>
        request(base, "POST", "/api/auth/login", {
          jar,
          csrf: jar.get("pb_csrf"),
          body: { email: adminEmail, password: adminPassword },
        }),
      );
      if (result.status === 200) loginSamples.push(ms);
      else report.errors.push({ step: "login", status: result.status, body: result.json });
    }
    report.http.login = stats(loginSamples);
    report.functional.sessionCookie = jar.has("pb_session");

    const me = await request(base, "GET", "/api/auth/me", { jar });
    report.functional.adminMeRole = me.json?.user?.role ?? null;

    const stamp = Date.now();
    custEmail = `phase8b-${stamp}@example.com`;
    const custJar = new Map();
    await request(base, "GET", "/api/auth/csrf", { jar: custJar });
    const reg = await request(base, "POST", "/api/auth/register", {
      jar: custJar,
      csrf: custJar.get("pb_csrf"),
      body: {
        email: custEmail,
        password: "Phase8bPass123!",
        firstName: "Phase",
        lastName: "EightB",
        phone: "07253111111",
      },
    });
    report.functional.customerRegisterStatus = reg.status;
    const denied = await request(base, "GET", "/api/admin/orders/sync", { jar: custJar });
    report.functional.customerAdminSyncStatus = denied.status;

    const quoteBody = { fulfillment: "PICKUP", items: [catalog.item] };
    const quoteSamples = [];
    for (let i = 0; i < trials; i++) {
      const qJar = new Map();
      await request(base, "GET", "/api/auth/csrf", { jar: qJar });
      const { ms, result } = await timed(() =>
        request(base, "POST", "/api/orders/quote", {
          jar: qJar,
          csrf: qJar.get("pb_csrf"),
          body: quoteBody,
        }),
      );
      if (result.status === 200) quoteSamples.push(ms);
      else report.errors.push({ step: "quote", status: result.status, body: result.json });
    }
    report.http.quote = stats(quoteSamples);

    const createSamples = [];
    keys = [];
    for (let i = 0; i < trials; i++) {
      const cJar = new Map();
      await request(base, "GET", "/api/auth/csrf", { jar: cJar });
      const key = `phase8b-perf-${stamp}-${i}`;
      keys.push(key);
      const { ms, result } = await timed(() =>
        request(base, "POST", "/api/orders", {
          jar: cJar,
          csrf: cJar.get("pb_csrf"),
          body: {
            fulfillment: "PICKUP",
            idempotencyKey: key,
            customer: { firstName: "Phase", lastName: "Perf", email: "", phone: "07253999999" },
            address: { street: "", postalCode: "", city: "" },
            notes: "",
            paymentMethod: "CASH",
            items: [catalog.item],
          },
        }),
      );
      if (result.status === 201) createSamples.push(ms);
      else report.errors.push({ step: "create", status: result.status, body: result.json });
    }
    report.http.createOrder = stats(createSamples);

    const syncSamples = [];
    for (let i = 0; i < trials; i++) {
      const { ms, result } = await timed(() => request(base, "GET", "/api/admin/orders/sync?limit=20", { jar }));
      if (result.status === 200) syncSamples.push(ms);
      else report.errors.push({ step: "adminSync", status: result.status, body: result.json });
    }
    report.http.adminSync = stats(syncSamples);
  } finally {
    if (keys.length) await prisma.order.deleteMany({ where: { idempotencyKey: { in: keys } } });
    if (custEmail) await prisma.user.deleteMany({ where: { email: custEmail } }).catch(() => undefined);
    await restoreHours(catalog.hourRestore);
  }
}

async function main() {
  try {
    if (mode !== "http-only") {
      await measureNeon(mode === "neon-cold" ? "afterIdle" : "warm");
    }
    if (mode !== "neon-only" && mode !== "neon-cold") {
      await measureHttp();
    }
  } catch (error) {
    report.errors.push({ step: "fatal", message: String(error?.message || error) });
  } finally {
    report.finishedAt = new Date().toISOString();
    writeFileSync(outFile, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ outFile, neon: report.neon, http: report.http, functional: report.functional, errorCount: report.errors.length }, null, 2));
    await prisma.$disconnect();
  }
}

await main();
