import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBackendEnv } from "../../../__tests__/load-backend-env";

loadBackendEnv();

const { prisma } = await import("@/server/db/prisma");
const { ensureOrderArchiveStorage } = await import("../order-archive-schema");
const { deleteAdminOrders } = await import("../orders.service");
const { issueInvoiceForOrder } = await import("../../invoices/invoice.service");

const createdOrderIds: string[] = [];

async function makeOrder(label: string) {
  const order = await prisma.order.create({
    data: {
      status: "ACCEPTED",
      fulfillment: "PICKUP",
      customerFirstName: "QA",
      customerLastName: label,
      customerEmail: "qa-delete@example.com",
      customerPhone: "0000",
      notes: "[PB-QA] delete",
      idempotencyKey: `pb-qa-delete-${crypto.randomUUID()}`,
      subtotalCents: 1200,
      discountCents: 0,
      deliveryFeeCents: 0,
      totalCents: 1200,
      minimumOrderCents: 0,
      items: {
        create: {
          sku: "QA",
          productName: "Pizza Salami",
          variantLabel: "Klein",
          variantDetail: "",
          unitPriceCents: 1200,
          quantity: 1,
          lineTotalCents: 1200,
          customizationJson: {},
        },
      },
      payment: { create: { method: "CASH", status: "UNPAID" } },
    },
  });
  createdOrderIds.push(order.id);
  return order;
}

describe("deleteAdminOrders", () => {
  beforeAll(async () => {
    await ensureOrderArchiveStorage();
  });

  afterAll(async () => {
    if (createdOrderIds.length) {
      await prisma.printJob.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.printIntent.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.invoiceEvent.deleteMany({ where: { invoice: { orderId: { in: createdOrderIds } } } });
      await prisma.invoiceItem.deleteMany({ where: { invoice: { orderId: { in: createdOrderIds } } } });
      await prisma.invoice.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.payment.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.orderItem.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    await prisma.$disconnect();
  });

  it("removes the order, its invoice, and its print rows, and leaves other orders", async () => {
    const target = await makeOrder("Weg");
    const keeper = await makeOrder("Bleibt");
    const invoice = await issueInvoiceForOrder(target.id);
    await prisma.printIntent.create({ data: { orderId: target.id, dedupeKey: "AUTO" } });
    await prisma.printJob.create({
      data: { invoiceId: invoice.id, orderId: target.id, dedupeKey: "DELETE-TEST", documentName: "qa" },
    });

    const result = await deleteAdminOrders([target.id, "missing-order"]);

    expect(result.deleted).toBe(1);
    expect(await prisma.order.findUnique({ where: { id: target.id } })).toBeNull();
    expect(await prisma.invoice.count({ where: { orderId: target.id } })).toBe(0);
    expect(await prisma.printJob.count({ where: { orderId: target.id } })).toBe(0);
    expect(await prisma.printIntent.count({ where: { orderId: target.id } })).toBe(0);
    expect(await prisma.payment.count({ where: { orderId: target.id } })).toBe(0);
    expect(await prisma.order.findUnique({ where: { id: keeper.id } })).not.toBeNull();
  });
});
