import { schemaBootstrap } from "@/server/db/schema-bootstrap";

const statements = [
  `ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "discountPercent" INTEGER`,
  `ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "discountStartsAt" TIMESTAMP(3)`,
  `ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "discountEndsAt" TIMESTAMP(3)`,
  `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "productDiscountCents" INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "originalUnitPriceCents" INTEGER`,
  `ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "discountPercent" INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE "OrderItem" ADD COLUMN IF NOT EXISTS "productDiscountCents" INTEGER NOT NULL DEFAULT 0`,
];

export const ensureDiscountStorage = schemaBootstrap("discount", statements);
