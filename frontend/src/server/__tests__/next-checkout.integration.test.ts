import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { berlinClock, OUTSIDE_DELIVERY_RADIUS_MESSAGE } from "@pizzablitz/shared";
import { loadBackendEnv } from "./load-backend-env";

loadBackendEnv();

const { prisma } = await import("@/server/db/prisma");
const { createOrder, quoteOrder } = await import("@/server/services/orders/orders.service");
const { orderSchema, quoteSchema } = await import("@/server/services/orders/orders.schema");
const { syncAdminOrders, syncTrackedOrder } = await import("@/server/services/orders/order-sync");
const { collectCashPayment, updateOrderStatus } = await import("@/server/services/orders/orders.service");
const { handleAdminRequest } = await import("@/server/services/admin/admin-http");
const api = await import("@/app/api/[...path]/route");
const { NextRequest } = await import("next/server");
async function healthGet() {
  return api.GET(new NextRequest("http://localhost/api/health"), {
    params: Promise.resolve({ path: ["health"] }),
  });
}

const keys: string[] = [];
function key(name: string) {
  const value = `next-audit-${name}-${Date.now()}`;
  keys.push(value);
  return value;
}

describe("Next.js server checkout + sync (measured)", () => {
  let restaurant: { id: string; latitude: number; longitude: number } | null = null;
  let previousHour: { id: string; opens: string; closes: string } | null = null;
  let createdHourId: string | null = null;
  let item: { productId: string; variantId: string; quantity: number; choiceOptionIds: string[]; extraIds: string[] };
  let area: { id: string; postalCode: string };
  const timings: Record<string, number> = {};

  beforeAll(async () => {
    await prisma.$queryRaw`SELECT 1`;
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

  afterAll(async () => {
    try {
      if (previousHour) {
        await prisma.openingHours.update({
          where: { id: previousHour.id },
          data: { opens: previousHour.opens, closes: previousHour.closes },
        });
      }
      if (createdHourId) await prisma.openingHours.delete({ where: { id: createdHourId } });
      const orders = await prisma.order.findMany({
        where: { OR: [{ idempotencyKey: { in: keys } }, { idempotencyKey: { startsWith: "next-audit-" } }] },
        select: { id: true },
      });
      const ids = orders.map((order) => order.id);
      if (ids.length) {
        await prisma.invoiceEvent.deleteMany({ where: { invoice: { orderId: { in: ids } } } });
        await prisma.invoiceItem.deleteMany({ where: { invoice: { orderId: { in: ids } } } });
        await prisma.invoice.deleteMany({ where: { orderId: { in: ids } } });
        await prisma.order.deleteMany({ where: { id: { in: ids } } });
      }
    } finally {
      // Persist measured timings for the audit report reader
      console.log("AUDIT_TIMINGS_MS", JSON.stringify(timings));
      await prisma.$disconnect();
    }
  });

  function deliveryInput(overrides: Record<string, unknown> = {}) {
    return orderSchema.parse({
      fulfillment: "DELIVERY",
      idempotencyKey: key("delivery"),
      customer: { firstName: "Audit", lastName: "Gast", email: " Audit@Example.com ", phone: "07253 123456" },
      address: {
        street: "Kuhngasse 1",
        postalCode: area.postalCode,
        city: "Östringen",
        latitude: restaurant!.latitude + 0.01,
        longitude: restaurant!.longitude,
      },
      notes: "[PB-QA] checkout",
      paymentMethod: "CASH",
      items: [item],
      deliveryAreaId: area.id,
      postalCode: area.postalCode,
      ...overrides,
    });
  }

  it("GET /api/health responds without DB", async () => {
    const started = performance.now();
    const res = await healthGet();
    timings.healthMs = Math.round(performance.now() - started);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.runtime).toBe("next");
  });

  it("quotes and creates a delivery order with lowercase email and UNPAID cash", async () => {
    const quoteBody = quoteSchema.parse({
      fulfillment: "DELIVERY",
      postalCode: area.postalCode,
      deliveryAreaId: area.id,
      items: [item],
      latitude: restaurant!.latitude + 0.01,
      longitude: restaurant!.longitude,
    });
    const quoteStarted = performance.now();
    const quote = await quoteOrder(quoteBody);
    timings.quoteMs = Math.round(performance.now() - quoteStarted);
    expect(quote.totalCents).toBeGreaterThan(0);

    const createStarted = performance.now();
    const order = await createOrder(deliveryInput({ idempotencyKey: key("create") }));
    timings.createOrderMs = Math.round(performance.now() - createStarted);

    expect(order.status).toBe("PENDING");
    expect(order.customerEmail).toBe("audit@example.com");
    expect(order.payment?.method).toBe("CASH");
    expect(order.payment?.status).toBe("UNPAID");
    expect(order.orderCode).toMatch(/^PB-\d{4,}$/);
    expect(order.trackingToken).toBeTruthy();
  });

  it("rejects outside 20 km with the exact message", async () => {
    await expect(
      createOrder(
        deliveryInput({
          idempotencyKey: key("radius"),
          address: {
            street: "Far Away",
            postalCode: area.postalCode,
            city: "Östringen",
            latitude: restaurant!.latitude + 5,
            longitude: restaurant!.longitude + 5,
          },
        }),
      ),
    ).rejects.toMatchObject({ message: OUTSIDE_DELIVERY_RADIUS_MESSAGE, code: "RADIUS" });
  });

  it("rejects disabled card/sofort payment methods", async () => {
    for (const paymentMethod of ["CARD", "SOFORT"] as const) {
      await expect(createOrder(deliveryInput({ idempotencyKey: key(paymentMethod), paymentMethod }))).rejects.toMatchObject({
        code: "PAYMENT_NOT_CONFIGURED",
      });
    }
  });

  it("returns the same order for duplicate idempotency keys", async () => {
    const idempotencyKey = key("idem");
    const first = await createOrder(deliveryInput({ idempotencyKey }));
    const second = await createOrder(deliveryInput({ idempotencyKey }));
    expect(second.id).toBe(first.id);
    expect(second.trackingToken).toBeUndefined();
  });

  it("pickup order uses shop coordinates path without delivery area", async () => {
    const started = performance.now();
    const order = await createOrder(
      orderSchema.parse({
        fulfillment: "PICKUP",
        idempotencyKey: key("pickup"),
        customer: { firstName: "Audit", lastName: "Pickup", email: "", phone: "07253 999999" },
        address: { street: "", postalCode: "", city: "" },
        notes: "[PB-QA] checkout",
        paymentMethod: "CASH",
        items: [item],
      }),
    );
    timings.pickupCreateMs = Math.round(performance.now() - started);
    expect(order.fulfillment).toBe("PICKUP");
    expect(order.status).toBe("PENDING");
  });

  it("admin sync and track sync return cursors; cash collect bumps detectability", async () => {
    const created = await createOrder(deliveryInput({ idempotencyKey: key("sync") }));
    const syncStarted = performance.now();
    const sync = await syncAdminOrders({ since: null, sinceId: null, limit: 20 });
    timings.adminSyncMs = Math.round(performance.now() - syncStarted);
    expect(sync.items.length).toBeGreaterThan(0);
    expect(sync.nextSince).toBeTruthy();

    const trackStarted = performance.now();
    const tracked = await syncTrackedOrder(created.trackingToken!, null, null);
    timings.trackSyncMs = Math.round(performance.now() - trackStarted);
    expect(tracked.changed).toBe(true);
    expect(tracked.item?.id).toBe(created.id);

    await updateOrderStatus(created.id, "ACCEPTED");
    const afterStatus = await syncTrackedOrder(created.trackingToken!, tracked.nextSince, tracked.nextSinceId);
    expect(afterStatus.changed).toBe(true);

    const paid = await collectCashPayment(created.id);
    expect(paid.payment?.status).toBe("PAID");
    expect(paid.payment?.paidAt).toBeTruthy();
  });

  it("admin stats works and order list pageSize max remains 50 (not 200)", async () => {
    const statsStarted = performance.now();
    const stats = await handleAdminRequest({
      method: "GET",
      path: ["stats"],
      url: new URL("http://localhost/api/admin/stats"),
      body: undefined,
      adminUserId: "audit",
    });
    timings.adminStatsMs = Math.round(performance.now() - statsStarted);
    expect(stats.body).toMatchObject({
      totalOrders: expect.any(Number),
      pendingOrders: expect.any(Number),
      completedOrders: expect.any(Number),
      dailySalesCents: expect.any(Number),
    });

    await expect(
      handleAdminRequest({
        method: "GET",
        path: ["orders"],
        url: new URL("http://localhost/api/admin/orders?pageSize=200"),
        body: undefined,
        adminUserId: "audit",
      }),
    ).rejects.toThrow();
  });

  it("guest tracking token cannot access another order via sync helper isolation", async () => {
    const a = await createOrder(deliveryInput({ idempotencyKey: key("tok-a") }));
    const b = await createOrder(deliveryInput({ idempotencyKey: key("tok-b") }));
    const tracked = await syncTrackedOrder(a.trackingToken!, null, null);
    expect(tracked.item?.id).toBe(a.id);
    expect(tracked.item?.id).not.toBe(b.id);
  });
});
