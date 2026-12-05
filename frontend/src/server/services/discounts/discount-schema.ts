import { prisma } from "@/server/db/prisma";

const statements = [
  `ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "discountPercent" INTEGER`,
  `ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "discountStartsAt" TIMESTAMP(3)`,
  `ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "discountEndsAt" TIMESTAMP(3)`,
  `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "productDiscountCents" INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "originalUnitPriceCents" INTEGER`,
  `ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "discountPercent" INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "productDiscountCents" INTEGER NOT NULL DEFAULT 0`,
];

let ready: Promise<void> | null = null;

export function ensureDiscountStorage() {
  ready ??= (async () => {
    for (const statement of statements) await prisma.$executeRawUnsafe(statement);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}
