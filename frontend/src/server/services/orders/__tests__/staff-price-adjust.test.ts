import { afterAll, describe, expect, it } from "vitest";
import { loadBackendEnv } from "../../../__tests__/load-backend-env";

loadBackendEnv();

const { prisma } = await import("@/server/db/prisma");
const { priceItems } = await import("../orders.service");

describe("staff price adjust", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("applies the phone-order unit adjustment only when staff pricing is allowed", async () => {
    const variant = await prisma.productVariant.findFirst({
      where: { product: { available: true }, choiceGroups: { none: { required: true } } },
    });
    if (!variant) throw new Error("No product variant available");
    const item = {
      productId: variant.productId,
      variantId: variant.id,
      quantity: 1,
      choiceOptionIds: [] as string[],
      extraIds: [] as string[],
      staffPriceAdjustCents: 50 as const,
    };
    const staff = await priceItems([item], { allowStaffDiscount: true });
    const publicPrice = await priceItems([item]);
    const raised = await priceItems([{ ...item, staffPriceAdjustCents: 300 }], { allowStaffDiscount: true });
    const discounted = await priceItems([{ ...item, discountPercent: 10, staffPriceAdjustCents: -100 }], { allowStaffDiscount: true });
    const floored = await priceItems([{ ...item, staffPriceAdjustCents: -300 }], { allowStaffDiscount: true });
    expect(staff.lines[0]?.priced.unitPriceCents).toBe(publicPrice.lines[0]!.priced.unitPriceCents + 50);
    expect(raised.lines[0]?.priced.unitPriceCents).toBe(publicPrice.lines[0]!.priced.unitPriceCents + 300);
    expect(publicPrice.lines[0]?.priced.unitPriceCents).toBe((await priceItems([{ ...item, staffPriceAdjustCents: 0 }])).lines[0]?.priced.unitPriceCents);
    expect((await priceItems([{ ...item, staffPriceAdjustCents: 300 }])).lines[0]?.priced.unitPriceCents).toBe(publicPrice.lines[0]!.priced.unitPriceCents);
    const staffTen = Math.round((publicPrice.lines[0]!.priced.unitPriceCents * 90) / 100);
    expect(discounted.lines[0]?.priced.unitPriceCents).toBe(Math.max(0, staffTen - 100));
    expect(floored.lines[0]?.priced.unitPriceCents).toBeGreaterThanOrEqual(0);
  });
});
