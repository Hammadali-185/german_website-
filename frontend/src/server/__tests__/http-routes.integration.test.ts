import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { berlinClock } from "@pizzablitz/shared";
import { loadBackendEnv } from "./load-backend-env";
import {
  applySetCookies,
  clearRequestCookies,
  makeRequest,
  requestCookies,
  setCookieHeaderLines,
} from "./http-cookie-jar";

loadBackendEnv();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = requestCookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
  }),
}));

const { prisma } = await import("@/server/db/prisma");
const { hashToken } = await import("@/server/utils/password");
const { CSRF_COOKIE, SESSION_COOKIE } = await import("@/server/auth/cookies");
const { orderSchema } = await import("@/server/services/orders/orders.schema");

const api = await import("@/app/api/[...path]/route");

const stamp = Date.now();
const customerEmail = `http-cust-${stamp}@example.com`;
const customerPassword = "HttpCustPass123!";
const createdUserIds: string[] = [];
const sessionTokens: string[] = [];
const orderKeys: string[] = [];
const timings: Record<string, number> = {};

function pathParams(...path: string[]) {
  return { params: Promise.resolve({ path }) };
}

describe("HTTP Route Handlers — CSRF, cookies, auth, checkout, admin", () => {
  let restaurant: { id: string; latitude: number; longitude: number };
  let previousHour: { id: string; opens: string; closes: string } | null = null;
  let createdHourId: string | null = null;
  let item: { productId: string; variantId: string; quantity: number; choiceOptionIds: string[]; extraIds: string[] };
  let area: { id: string; postalCode: string };
  let adminEmail: string;
  let adminPassword: string;

  beforeAll(async () => {
    await prisma.$queryRaw`SELECT 1`;
    adminEmail = process.env.ADMIN_EMAIL!;
    adminPassword = process.env.ADMIN_PASSWORD!;
    if (!adminEmail || !adminPassword) throw new Error("ADMIN_EMAIL/ADMIN_PASSWORD required");

    const found = await prisma.restaurant.findFirst({ include: { hours: true } });
    if (!found) throw new Error("Restaurant missing");
    restaurant = found;
    const today = berlinClock(new Date()).day;
    const currentHour = found.hours.find((hour) => hour.day === today);
    if (currentHour) {
      previousHour = { id: currentHour.id, opens: currentHour.opens, closes: currentHour.closes };
      await prisma.openingHours.update({ where: { id: currentHour.id }, data: { opens: "00:00", closes: "23:59" } });
    } else {
      const created = await prisma.openingHours.create({
        data: { restaurantId: found.id, day: today, label: today, opens: "00:00", closes: "23:59" },
      });
      createdHourId = created.id;
    }
    await prisma.restaurant.update({ where: { id: found.id }, data: { holidayMode: false } });

    const variants = await prisma.productVariant.findMany({
      where: { product: { available: true } },
      include: { product: true, choiceGroups: true },
      orderBy: { priceCents: "desc" },
    });
    const variant = variants.find((entry) => entry.choiceGroups.every((group) => !group.required));
    if (!variant) throw new Error("No orderable variant");
    const areaRow = await prisma.deliveryArea.findFirst({ where: { active: true, postalCode: "76684" } });
    if (!areaRow) throw new Error("Area 76684 missing");
    area = areaRow;
    const quantity = Math.min(50, Math.max(1, Math.ceil((areaRow.minimumOrderCents + 100) / variant.priceCents)));
    item = { productId: variant.productId, variantId: variant.id, quantity, choiceOptionIds: [], extraIds: [] };
  });

  beforeEach(() => {
    clearRequestCookies();
  });

  afterAll(async () => {
    try {
      if (previousHour) {
        await prisma.openingHours.update({
          where: { id: previousHour.id },
          data: { opens: previousHour.opens, closes: previousHour.closes },
        });
      }
      if (createdHourId) await prisma.openingHours.delete({ where: { id: createdHourId } });
      if (orderKeys.length) {
        const orders = await prisma.order.findMany({
          where: { idempotencyKey: { in: orderKeys } },
          select: { id: true },
        });
        const orderIds = orders.map((order) => order.id);
        if (orderIds.length) {
          await prisma.printJob.deleteMany({ where: { orderId: { in: orderIds } } });
          await prisma.printIntent.deleteMany({ where: { orderId: { in: orderIds } } });
          await prisma.invoice.deleteMany({ where: { orderId: { in: orderIds } } });
          await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
          await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
        }
        await prisma.order.deleteMany({ where: { idempotencyKey: { in: orderKeys } } });
      }
      if (sessionTokens.length) {
        await prisma.session.deleteMany({ where: { tokenHash: { in: sessionTokens.map(hashToken) } } });
      }
      if (createdUserIds.length) await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    } finally {
      console.log("AUDIT_HTTP_TIMINGS_MS", JSON.stringify(timings));
      await prisma.$disconnect();
    }
  });

  async function issueCsrfToken() {
    const started = performance.now();
    const res = await api.GET(makeRequest("GET", "http://localhost/api/auth/csrf"), pathParams("auth", "csrf"));
    timings.csrfMs = Math.round(performance.now() - started);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.csrfToken).toBeTruthy();
    applySetCookies(res);
    expect(requestCookies.get(CSRF_COOKIE)).toBe(body.csrfToken);
    return body.csrfToken as string;
  }

  it("generates CSRF token via GET /api/auth/csrf and validates it on mutations", async () => {
    const csrf = await issueCsrfToken();

    const bad = await api.POST(
      makeRequest("POST", "http://localhost/api/auth/login", {
        body: { email: adminEmail, password: adminPassword },
      }),
      pathParams("auth", "login"),
    );
    expect(bad.status).toBe(403);
    const badBody = await bad.json();
    expect(badBody.code).toBe("CSRF");

    const mismatched = await api.POST(
      makeRequest("POST", "http://localhost/api/auth/login", {
        body: { email: adminEmail, password: adminPassword },
        csrf: "wrong-token",
      }),
      pathParams("auth", "login"),
    );
    expect(mismatched.status).toBe(403);

    const ok = await api.POST(
      makeRequest("POST", "http://localhost/api/auth/login", {
        body: { email: adminEmail, password: adminPassword },
        csrf,
      }),
      pathParams("auth", "login"),
    );
    expect(ok.status).toBe(200);
  });

  it("login sets pb_session and logout clears it", async () => {
    const csrf = await issueCsrfToken();
    const started = performance.now();
    const loginRes = await api.POST(
      makeRequest("POST", "http://localhost/api/auth/login", {
        body: { email: adminEmail, password: adminPassword },
        csrf,
      }),
      pathParams("auth", "login"),
    );
    timings.loginMs = Math.round(performance.now() - started);
    expect(loginRes.status).toBe(200);
    applySetCookies(loginRes);
    const session = requestCookies.get(SESSION_COOKIE);
    expect(session).toBeTruthy();
    sessionTokens.push(session!);
    const setCookies = setCookieHeaderLines(loginRes);
    expect(setCookies.some((line) => line.startsWith(`${SESSION_COOKIE}=`))).toBe(true);

    const me = await api.GET(makeRequest("GET", "http://localhost/api/auth/me"), pathParams("auth", "me"));
    expect(me.status).toBe(200);
    const meBody = await me.json();
    expect(meBody.user?.email).toBe(adminEmail.toLowerCase());
    expect(meBody.user?.role).toBe("ADMIN");

    const logoutCsrf = requestCookies.get(CSRF_COOKIE) ?? (await issueCsrfToken());
    const logoutRes = await api.POST(
      makeRequest("POST", "http://localhost/api/auth/logout", { body: {}, csrf: logoutCsrf }),
      pathParams("auth", "logout"),
    );
    expect(logoutRes.status).toBe(200);
    applySetCookies(logoutRes);
    expect(requestCookies.get(SESSION_COOKIE) ?? "").toBe("");
  });

  it("registers a customer and authenticates via session cookie", async () => {
    const csrf = await issueCsrfToken();
    const started = performance.now();
    const res = await api.POST(
      makeRequest("POST", "http://localhost/api/auth/register", {
        csrf,
        body: {
          email: customerEmail,
          password: customerPassword,
          firstName: "Http",
          lastName: "Customer",
          phone: "07253123456",
        },
      }),
      pathParams("auth", "register"),
    );
    timings.registerMs = Math.round(performance.now() - started);
    expect(res.status).toBe(201);
    const body = await res.json();
    createdUserIds.push(body.user.id);
    applySetCookies(res);
    const session = requestCookies.get(SESSION_COOKIE);
    expect(session).toBeTruthy();
    sessionTokens.push(session!);

    const me = await api.GET(makeRequest("GET", "http://localhost/api/auth/me"), pathParams("auth", "me"));
    const meBody = await me.json();
    expect(meBody.user?.email).toBe(customerEmail);
    expect(meBody.user?.role).toBe("CUSTOMER");
  });

  it("rejects customer session on admin sync (authorization)", async () => {
    const csrf = await issueCsrfToken();
    const loginRes = await api.POST(
      makeRequest("POST", "http://localhost/api/auth/login", {
        csrf,
        body: { email: customerEmail, password: customerPassword },
      }),
      pathParams("auth", "login"),
    );
    expect(loginRes.status).toBe(200);
    applySetCookies(loginRes);
    sessionTokens.push(requestCookies.get(SESSION_COOKIE)!);

    const sync = await api.GET(
      makeRequest("GET", "http://localhost/api/admin/orders/sync"),
      pathParams("admin", "orders", "sync"),
    );
    expect(sync.status).toBe(403);
    const body = await sync.json();
    expect(body.code).toBe("FORBIDDEN");
  });

  it("creates a checkout order over HTTP with CSRF", async () => {
    const csrf = await issueCsrfToken();
    const idempotencyKey = `http-order-${stamp}`;
    orderKeys.push(idempotencyKey);
    const payload = orderSchema.parse({
      fulfillment: "DELIVERY",
      idempotencyKey,
      customer: { firstName: "Http", lastName: "Order", email: "http-order@example.com", phone: "07253111111" },
      address: {
        street: "Kuhngasse 1",
        postalCode: area.postalCode,
        city: "Östringen",
        latitude: restaurant.latitude + 0.01,
        longitude: restaurant.longitude,
      },
      notes: "",
      paymentMethod: "CASH",
      items: [item],
      deliveryAreaId: area.id,
      postalCode: area.postalCode,
    });

    const started = performance.now();
    const res = await api.POST(
      makeRequest("POST", "http://localhost/api/orders", { csrf, body: payload }),
      pathParams("orders"),
    );
    timings.httpCreateOrderMs = Math.round(performance.now() - started);
    expect(res.status).toBe(201);
    const order = await res.json();
    expect(order.status).toBe("PENDING");
    expect(order.payment?.method).toBe("CASH");
    expect(order.orderCode).toMatch(/^PB-\d{4,}$/);
    expect(order.trackingToken).toBeTruthy();
  });

  it("admin login, order sync, and cash collection over HTTP", async () => {
    const csrf = await issueCsrfToken();
    const loginRes = await api.POST(
      makeRequest("POST", "http://localhost/api/auth/login", {
        csrf,
        body: { email: adminEmail, password: adminPassword },
      }),
      pathParams("auth", "login"),
    );
    expect(loginRes.status).toBe(200);
    applySetCookies(loginRes);
    sessionTokens.push(requestCookies.get(SESSION_COOKIE)!);

    const syncStarted = performance.now();
    const syncRes = await api.GET(
      makeRequest("GET", "http://localhost/api/admin/orders/sync?limit=20"),
      pathParams("admin", "orders", "sync"),
    );
    timings.httpAdminSyncMs = Math.round(performance.now() - syncStarted);
    expect(syncRes.status).toBe(200);
    const syncBody = await syncRes.json();
    expect(Array.isArray(syncBody.items)).toBe(true);
    expect(syncBody.nextSince).toBeTruthy();

    const unpaid = await prisma.order.findFirst({
      where: { idempotencyKey: { in: orderKeys }, payment: { status: "UNPAID" } },
      include: { payment: true },
      orderBy: { createdAt: "desc" },
    });
    expect(unpaid).toBeTruthy();

    const payCsrf = requestCookies.get(CSRF_COOKIE)!;
    const payStarted = performance.now();
    const payRes = await api.POST(
      makeRequest("POST", `http://localhost/api/admin/orders/${unpaid!.id}/payment`, {
        csrf: payCsrf,
        body: { collected: true },
      }),
      pathParams("admin", "orders", unpaid!.id, "payment"),
    );
    timings.httpCashCollectMs = Math.round(performance.now() - payStarted);
    expect(payRes.status).toBe(200);
    const paid = await payRes.json();
    expect(paid.payment?.status).toBe("PAID");
    expect(paid.payment?.paidAt).toBeTruthy();
  });
});
