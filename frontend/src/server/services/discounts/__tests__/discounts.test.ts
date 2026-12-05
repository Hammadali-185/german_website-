import { afterAll, describe, expect, it } from "vitest";
import { discountBaseCents, activeDiscountPercent } from "@pizzablitz/shared";
import { loadBackendEnv } from "../../../__tests__/load-backend-env";

loadBackendEnv();

const { prisma } = await import("@/server/db/prisma");
const { applyDiscount } = await import("../discount.service");
const { priceItems } = await import("../../orders/orders.service");
const { issueInvoiceForOrder } = await import("../../invoices/invoice.service");

describe("product discounts", () => {
  it("calculates 15 percent from the original price and ignores expired windows", () => {
    expect(discountBaseCents(2000, 15)).toBe(1700);
    expect(discountBaseCents(1200, 15)).toBe(1020);
    expect(discountBaseCents(199, 15)).toBe(169);
    expect(() => discountBaseCents(2000, 100)).toThrow();
    expect(activeDiscountPercent({ discountPercent: 15, discountStartsAt: new Date(Date.now() + 60_000) })).toBe(0);
    expect(activeDiscountPercent({ discountPercent: 15, discountEndsAt: new Date(Date.now() - 60_000) })).toBe(0);
    expect(activeDiscountPercent({ discountPercent: 15 })).toBe(15);
  });
});

describe("discount persistence", () => {
  const ids: { categoryId?: string; productId?: string; orderId?: string } = {};

  afterAll(async () => {
    if (ids.orderId) {
      await prisma.invoiceEvent.deleteMany({ where: { invoice: { orderId: ids.orderId } } });
      await prisma.invoiceItem.deleteMany({ where: { invoice: { orderId: ids.orderId } } });
      await prisma.invoice.deleteMany({ where: { orderId: ids.orderId } });
      await prisma.order.deleteMany({ where: { id: ids.orderId } });
    }
    if (ids.productId) await prisma.product.deleteMany({ where: { id: ids.productId } });
    if (ids.categoryId) await prisma.category.deleteMany({ where: { id: ids.categoryId } });
    await prisma.$disconnect();
  });

  it("prices checkout and the invoice from the discount active at purchase", async () => {
    const stamp = Date.now();
    const category = await prisma.category.create({ data: { slug: `pbqa-disc-${stamp}`, name: "QA Rabatt", sortOrder: 9999 } });
    ids.categoryId = category.id;
    const product = await prisma.product.create({
      data: {
        sku: "PBQA-D",
        name: "QA Pizza",
        description: "[PB-QA] discount",
        categoryId: category.id,
        variants: { create: { sourcePriceId: `qa-${stamp}`, label: "Normal", priceCents: 2000 } },
      },
      include: { variants: true },
    });
    ids.productId = product.id;
    const variant = product.variants[0];

    await applyDiscount({ productIds: [product.id], percent: 15 });
    await applyDiscount({ productIds: [product.id], percent: 15 });
    const priced = await priceItems([{ productId: product.id, variantId: variant.id, quantity: 2, choiceOptionIds: [], extraIds: [] }]);
    expect(priced.lines[0].priced.unitPriceCents).toBe(1700);
    expect(priced.productDiscountCents).toBe(600);
    expect(priced.originalSubtotalCents).toBe(4000);

    const order = await prisma.order.create({
      data: {
        status: "ACCEPTED",
        fulfillment: "PICKUP",
        customerFirstName: "QA",
        customerLastName: "Rabatt",
        customerPhone: "0000",
        notes: "[PB-QA] discount",
        subtotalCents: priced.subtotalCents,
        productDiscountCents: priced.productDiscountCents,
        deliveryFeeCents: 0,
        totalCents: priced.subtotalCents,
        minimumOrderCents: 0,
        items: {
          create: {
            sku: "PBQA-D",
            productName: "QA Pizza",
            variantLabel: "Normal",
            unitPriceCents: 1700,
            originalUnitPriceCents: 2000,
            discountPercent: 15,
            productDiscountCents: 600,
            quantity: 2,
            lineTotalCents: 3400,
            customizationJson: {},
          },
        },
        payment: { create: { method: "CASH", status: "UNPAID" } },
      },
    });
    ids.orderId = order.id;

    await applyDiscount({ productIds: [product.id], percent: 20 });
    const later = await priceItems([{ productId: product.id, variantId: variant.id, quantity: 1, choiceOptionIds: [], extraIds: [] }]);
    expect(later.lines[0].priced.unitPriceCents).toBe(1600);
    const stored = await prisma.orderItem.findFirst({ where: { orderId: order.id } });
    expect(stored?.unitPriceCents).toBe(1700);
    expect(stored?.discountPercent).toBe(15);

    const invoice = await issueInvoiceForOrder(order.id);
    expect(invoice.items[0].description).toContain("15 % Rabatt");
    expect(invoice.totalCents).toBe(3400);
    expect((invoice.totalsJson as { productDiscountCents: number }).productDiscountCents).toBe(600);

    await applyDiscount({
      productIds: [product.id],
      percent: 15,
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const future = await priceItems([{ productId: product.id, variantId: variant.id, quantity: 1, choiceOptionIds: [], extraIds: [] }]);
    expect(future.lines[0].priced.unitPriceCents).toBe(2000);

    await expect(applyDiscount({ productIds: [product.id], percent: 0 })).rejects.toThrow();
    await applyDiscount({ productIds: [product.id], percent: null });
  });
});
