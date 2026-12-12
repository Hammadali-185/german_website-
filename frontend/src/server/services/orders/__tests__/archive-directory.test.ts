import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBackendEnv } from "../../../__tests__/load-backend-env";

loadBackendEnv();
process.env.ARCHIVE_ACCESS_PASSWORD = "archive-test-pass";

const { prisma } = await import("@/server/db/prisma");
const { ensureOrderArchiveStorage } = await import("../order-archive-schema");
const { normalizePhoneKey } = await import("../../customers/customer-directory");
const { linkDirectoryCustomer } = await import("../../customers/customer-directory");
const {
  archiveOrder,
  permanentlyDeleteArchived,
  unlockArchive,
} = await import("../../admin/archive.service");
const { activeOrderIds } = await import("../../admin/order-query");
const { createOrder } = await import("../orders.service");
const { HttpError } = await import("@/server/utils/http");

const createdOrderIds: string[] = [];
const createdCustomerIds: string[] = [];

async function makeOrder(label: string) {
  const order = await prisma.order.create({
    data: {
      status: "ACCEPTED",
      fulfillment: "PICKUP",
      source: "WEBSITE",
      customerFirstName: "QA",
      customerLastName: label,
      customerPhone: "0000",
      notes: "[PB-QA] archive",
      idempotencyKey: `pb-qa-archive-${crypto.randomUUID()}`,
      subtotalCents: 1000,
      deliveryFeeCents: 0,
      totalCents: 1000,
      minimumOrderCents: 0,
      items: {
        create: {
          sku: "QA",
          productName: "Pizza Salami",
          variantLabel: "Klein",
          unitPriceCents: 1000,
          quantity: 1,
          lineTotalCents: 1000,
          customizationJson: { note: "ohne Zwiebeln" },
        },
      },
      payment: { create: { method: "CASH", status: "UNPAID" } },
    },
  });
  createdOrderIds.push(order.id);
  return order;
}

describe("archive and customer directory", () => {
  beforeAll(async () => {
    await ensureOrderArchiveStorage();
  });

  afterAll(async () => {
    if (createdOrderIds.length) {
      await prisma.printJob.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.invoice.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.payment.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.orderItem.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    const leaked = await prisma.order.findMany({
      where: { OR: [{ notes: "[PB-QA] phone" }, { notes: "Telefon Test" }, { idempotencyKey: { startsWith: "phone-test-" } }, { idempotencyKey: { startsWith: "pb-qa-phone-" } }] },
      select: { id: true },
    });
    const leakedIds = leaked.map((order) => order.id);
    if (leakedIds.length) {
      await prisma.printJob.deleteMany({ where: { orderId: { in: leakedIds } } });
      await prisma.printIntent.deleteMany({ where: { orderId: { in: leakedIds } } });
      await prisma.invoiceEvent.deleteMany({ where: { invoice: { orderId: { in: leakedIds } } } });
      await prisma.invoiceItem.deleteMany({ where: { invoice: { orderId: { in: leakedIds } } } });
      await prisma.invoice.deleteMany({ where: { orderId: { in: leakedIds } } });
      await prisma.payment.deleteMany({ where: { orderId: { in: leakedIds } } });
      await prisma.orderItem.deleteMany({ where: { orderId: { in: leakedIds } } });
      await prisma.notification.deleteMany({ where: { orderId: { in: leakedIds } } });
      await prisma.orderStatusEvent.deleteMany({ where: { orderId: { in: leakedIds } } });
      await prisma.order.deleteMany({ where: { id: { in: leakedIds } } });
    }
    if (createdCustomerIds.length) {
      await prisma.customer.deleteMany({ where: { id: { in: createdCustomerIds } } });
    }
    await prisma.customer.deleteMany({ where: { phoneKey: normalizePhoneKey("01765550199") } });
    await prisma.archiveAudit.deleteMany({ where: { detail: { contains: "QA-Archiv" } } });
    await prisma.$disconnect();
  });

  it("normalizes the same phone with different spacing", () => {
    expect(normalizePhoneKey("0176 56687202")).toBe(normalizePhoneKey("+49 176 56687202"));
    expect(normalizePhoneKey("0049-176-56687202")).toBe("4917656687202");
  });

  it("does not merge two customers when phone and email disagree", async () => {
    const phone = `0176${String(Date.now()).slice(-8)}`;
    const first = await linkDirectoryCustomer(prisma, {
      firstName: "Anna",
      lastName: "Archiv",
      phone,
      email: `anna-${crypto.randomUUID()}@example.com`,
    });
    const second = await linkDirectoryCustomer(prisma, {
      firstName: "Bert",
      lastName: "Archiv",
      phone: `0151${String(Date.now()).slice(-8)}`,
      email: first.email,
    });
    createdCustomerIds.push(first.id, second.id);
    expect(second.id).not.toBe(first.id);
    const again = await linkDirectoryCustomer(prisma, {
      firstName: "Anders",
      lastName: "Name",
      phone: `0176  ${phone.slice(4)}`,
      email: `other-${crypto.randomUUID()}@example.com`,
    });
    expect(again.id).toBe(first.id);
    expect(again.firstName).toBe("Anna");
  });

  it("archives an order without deleting it, then permanently deletes only that order", async () => {
    const order = await makeOrder("Weg");
    const keeper = await makeOrder("Bleibt");
    const customer = await linkDirectoryCustomer(prisma, {
      firstName: "QA",
      lastName: "Weg",
      phone: "01621234567",
      email: "qa-archive@example.com",
    });
    createdCustomerIds.push(customer.id);
    await prisma.order.update({ where: { id: order.id }, data: { customerId: customer.id } });
    await prisma.printJob.create({
      data: { orderId: order.id, dedupeKey: "DELETE-TEST", documentName: "qa", status: "PROCESSING" },
    });

    const admin = await prisma.user.findFirst({ where: { role: "ADMIN" }, select: { id: true } });
    expect(admin).toBeTruthy();
    await archiveOrder(order.id, admin!.id, "QA-Archiv");

    const still = await prisma.order.findUnique({ where: { id: order.id } });
    expect(still?.archivedAt).toBeTruthy();
    expect(await prisma.orderItem.count({ where: { orderId: order.id } })).toBe(1);
    const visible = await activeOrderIds({ sort: "newest", page: 1, pageSize: 20, q: String(order.publicNumber) });
    expect(visible).not.toContain(order.id);

    await expect(unlockArchive(admin!.id, "wrong-password", `archive-fail:test-${crypto.randomUUID()}`)).rejects.toBeInstanceOf(HttpError);
    await expect(permanentlyDeleteArchived([order.id], admin!.id)).rejects.toMatchObject({ code: "PRINT_IN_PROGRESS" });

    await prisma.printJob.update({ where: { id: (await prisma.printJob.findFirstOrThrow({ where: { orderId: order.id } })).id }, data: { status: "PENDING" } });
    const removed = await permanentlyDeleteArchived([order.id], admin!.id);
    expect(removed.deleted).toBe(1);
    expect(await prisma.order.findUnique({ where: { id: order.id } })).toBeNull();
    expect(await prisma.customer.findUnique({ where: { id: customer.id } })).not.toBeNull();
    expect(await prisma.order.findUnique({ where: { id: keeper.id } })).not.toBeNull();
    expect(await prisma.archiveAudit.count({ where: { orderId: order.id, action: "ARCHIVE" } })).toBe(1);
    await prisma.archiveAudit.deleteMany({ where: { orderId: order.id } });
    createdOrderIds.splice(createdOrderIds.indexOf(order.id), 1);
  });

  it("creates a phone order through the website order and print pipeline when the shop is open", async () => {
    const variant = await prisma.productVariant.findFirst({
      where: { product: { available: true }, choiceGroups: { none: { required: true } } },
      select: { id: true, productId: true },
    });
    expect(variant).toBeTruthy();
    const idempotencyKey = `phone-test-${crypto.randomUUID()}`;
    try {
      const order = await createOrder({
        fulfillment: "PICKUP",
        postalCode: "",
        items: [{ productId: variant!.productId, variantId: variant!.id, quantity: 1, choiceOptionIds: [], extraIds: [] }],
        idempotencyKey,
        customer: { firstName: "QA", lastName: "Telefon", email: "", phone: "01765550199" },
        address: { street: "", postalCode: "", city: "" },
        notes: "Telefon Test",
        paymentMethod: "CASH",
        source: "PHONE",
      });
      expect(order.source).toBe("PHONE");
      expect(await prisma.printIntent.count({ where: { orderId: order.id } })).toBe(1);
      const saved = await prisma.order.findUnique({ where: { id: order.id }, include: { items: true, payment: true } });
      expect(saved?.items).toHaveLength(1);
      expect(saved?.payment?.method).toBe("CASH");
      expect(saved?.payment?.status).toBe("UNPAID");
      await prisma.printJob.deleteMany({ where: { orderId: order.id } });
      await prisma.printIntent.deleteMany({ where: { orderId: order.id } });
      await prisma.invoiceEvent.deleteMany({ where: { invoice: { orderId: order.id } } });
      await prisma.invoiceItem.deleteMany({ where: { invoice: { orderId: order.id } } });
      await prisma.invoice.deleteMany({ where: { orderId: order.id } });
      await prisma.payment.deleteMany({ where: { orderId: order.id } });
      await prisma.orderItem.deleteMany({ where: { orderId: order.id } });
      await prisma.notification.deleteMany({ where: { orderId: order.id } });
      await prisma.order.deleteMany({ where: { id: order.id } });
      await prisma.customer.deleteMany({ where: { phoneKey: normalizePhoneKey("01765550199") } });
    } catch (error) {
      if (error instanceof HttpError && error.code === "CLOSED") {
        expect(error.code).toBe("CLOSED");
        return;
      }
      throw error;
    }
  });
});
