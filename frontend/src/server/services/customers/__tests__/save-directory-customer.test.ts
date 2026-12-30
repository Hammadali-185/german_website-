import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { berlinClock } from "@pizzablitz/shared";
import { loadBackendEnv } from "../../../__tests__/load-backend-env";

loadBackendEnv();

const { prisma } = await import("@/server/db/prisma");
const { saveDirectoryCustomer } = await import("../customer-directory");
const { handleAdminRequest } = await import("../../admin/admin-http");
const { createOrder } = await import("../../orders/orders.service");
const { HttpError } = await import("@/server/utils/http");

const createdCustomerIds: string[] = [];
const createdOrderIds: string[] = [];
let previousHour: { id: string; opens: string; closes: string } | null = null;
let createdHourId: string | null = null;
let previousHoliday: boolean | null = null;
let restaurantId: string | null = null;

describe("save directory customer and quick phone orders", () => {
  beforeAll(async () => {
    await prisma.$queryRaw`SELECT 1`;
    const found = await prisma.restaurant.findFirst({ include: { hours: true } });
    if (!found) throw new Error("Restaurant missing");
    restaurantId = found.id;
    previousHoliday = found.holidayMode;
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
  });

  afterAll(async () => {
    if (createdOrderIds.length) {
      await prisma.notification.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.printJob.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.printIntent.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.invoiceEvent.deleteMany({ where: { invoice: { orderId: { in: createdOrderIds } } } });
      await prisma.invoiceItem.deleteMany({ where: { invoice: { orderId: { in: createdOrderIds } } } });
      await prisma.invoice.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.payment.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.orderStatusEvent.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.orderItem.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    if (createdCustomerIds.length) {
      await prisma.customerAddress.deleteMany({ where: { customerId: { in: createdCustomerIds } } });
      await prisma.customer.deleteMany({ where: { id: { in: createdCustomerIds } } });
    }
    if (previousHour) {
      await prisma.openingHours.update({
        where: { id: previousHour.id },
        data: { opens: previousHour.opens, closes: previousHour.closes },
      });
    }
    if (createdHourId) await prisma.openingHours.delete({ where: { id: createdHourId } });
    if (restaurantId && previousHoliday != null) {
      await prisma.restaurant.update({ where: { id: restaurantId }, data: { holidayMode: previousHoliday } });
    }
    await prisma.$disconnect();
  });

  it("saves a customer with address and without creating an order", async () => {
    const phone = `0176${String(Date.now()).slice(-7)}`;
    const beforeOrders = await prisma.order.count();
    const saved = await saveDirectoryCustomer({
      firstName: "QA",
      lastName: "Kunde",
      phone,
      email: "",
      street: "Teststrasse",
      houseNumber: "12",
      postalCode: "76684",
      city: "Östringen",
    });
    createdCustomerIds.push(saved.id);
    expect(saved.firstName).toBe("QA");
    expect(saved.addresses[0]?.street).toBe("Teststrasse");
    expect(await prisma.order.count()).toBe(beforeOrders);

    const again = await handleAdminRequest({
      method: "POST",
      path: ["directory"],
      url: new URL("http://localhost/api/admin/directory"),
      body: {
        firstName: "QA",
        lastName: "Aktualisiert",
        phone,
        street: "Teststrasse",
        houseNumber: "12",
        postalCode: "76684",
        city: "Östringen",
      },
      adminUserId: "audit",
    });
    expect(again.status).toBe(201);
    expect((again.body as { id: string; lastName: string }).id).toBe(saved.id);
    expect((again.body as { lastName: string }).lastName).toBe("Aktualisiert");
    expect(await prisma.order.count()).toBe(beforeOrders);
  });

  it("rejects 000000 as a saved customer name", async () => {
    await expect(saveDirectoryCustomer({
      firstName: "000000",
      lastName: "—",
      phone: "01761234567",
    })).rejects.toBeInstanceOf(HttpError);
  });

  it("creates a 000000 phone order without a directory customer", async () => {
    const variant = await prisma.productVariant.findFirst({
      where: { product: { available: true }, choiceGroups: { none: { required: true } } },
    });
    if (!variant) throw new Error("No product variant available");
    const created = await createOrder({
      idempotencyKey: `pb-qa-quick-${crypto.randomUUID()}`,
      source: "PHONE",
      fulfillment: "PICKUP",
      postalCode: "",
      customer: { firstName: "000000", lastName: "—", phone: "000000", email: "" },
      address: { street: "", postalCode: "", city: "" },
      notes: "[PB-QA] quick order",
      paymentMethod: "CASH",
      items: [{
        productId: variant.productId,
        variantId: variant.id,
        quantity: 1,
        choiceOptionIds: [],
        extraIds: [],
      }],
    });
    createdOrderIds.push(created.id);
    const stored = await prisma.order.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.customerFirstName).toBe("000000");
    expect(stored.customerId).toBeNull();
    expect(stored.fulfillment).toBe("PICKUP");
  });
});
