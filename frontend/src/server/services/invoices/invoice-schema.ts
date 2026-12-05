import { prisma } from "@/server/db/prisma";

const MIGRATION = "20261205120000_invoices";
const CHECKSUM = "c500ac1b626884147a68f5a08139dbacaa6e733b39387a15cab961de794fc882";

const statements = [
  `DO $$ BEGIN
     CREATE TYPE "InvoiceKind" AS ENUM ('INVOICE', 'CREDIT_NOTE');
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN
     CREATE TYPE "InvoiceStatus" AS ENUM ('ISSUED', 'CANCELLED');
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `CREATE TABLE IF NOT EXISTS "InvoiceSettings" (
     "id" TEXT NOT NULL DEFAULT 'default',
     "legalName" TEXT NOT NULL DEFAULT '',
     "tradeName" TEXT NOT NULL DEFAULT '',
     "street" TEXT NOT NULL DEFAULT '',
     "postalCode" TEXT NOT NULL DEFAULT '',
     "city" TEXT NOT NULL DEFAULT '',
     "country" TEXT NOT NULL DEFAULT 'Deutschland',
     "phone" TEXT NOT NULL DEFAULT '',
     "email" TEXT NOT NULL DEFAULT '',
     "vatId" TEXT NOT NULL DEFAULT '',
     "taxNumber" TEXT NOT NULL DEFAULT '',
     "logoUrl" TEXT NOT NULL DEFAULT '',
     "prefix" TEXT NOT NULL DEFAULT 'RE',
     "footerText" TEXT NOT NULL DEFAULT '',
     "paymentTerms" TEXT NOT NULL DEFAULT 'Zahlbar bei Übergabe, sofern nicht anders angegeben.',
     "nextNumber" INTEGER NOT NULL DEFAULT 1,
     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     CONSTRAINT "InvoiceSettings_pkey" PRIMARY KEY ("id")
   )`,
  `CREATE TABLE IF NOT EXISTS "Invoice" (
     "id" TEXT NOT NULL,
     "number" TEXT NOT NULL,
     "kind" "InvoiceKind" NOT NULL DEFAULT 'INVOICE',
     "status" "InvoiceStatus" NOT NULL DEFAULT 'ISSUED',
     "sequence" INTEGER NOT NULL,
     "orderId" TEXT NOT NULL,
     "orderPublicNumber" INTEGER NOT NULL,
     "relatedInvoiceId" TEXT,
     "customerName" TEXT NOT NULL,
     "customerEmail" TEXT NOT NULL DEFAULT '',
     "paymentMethod" "PaymentMethod" NOT NULL,
     "paymentStatus" "PaymentStatus" NOT NULL,
     "totalCents" INTEGER NOT NULL,
     "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     "businessJson" JSONB NOT NULL,
     "customerJson" JSONB NOT NULL,
     "totalsJson" JSONB NOT NULL,
     "paymentJson" JSONB NOT NULL,
     "taxNote" TEXT NOT NULL,
     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     "updatedAt" TIMESTAMP(3) NOT NULL,
     CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
   )`,
  `CREATE TABLE IF NOT EXISTS "InvoiceItem" (
     "id" TEXT NOT NULL,
     "invoiceId" TEXT NOT NULL,
     "position" INTEGER NOT NULL,
     "sku" TEXT NOT NULL DEFAULT '',
     "description" TEXT NOT NULL,
     "quantity" INTEGER NOT NULL,
     "unitPriceCents" INTEGER NOT NULL,
     "lineTotalCents" INTEGER NOT NULL,
     CONSTRAINT "InvoiceItem_pkey" PRIMARY KEY ("id")
   )`,
  `CREATE TABLE IF NOT EXISTS "InvoiceEvent" (
     "id" TEXT NOT NULL,
     "invoiceId" TEXT NOT NULL,
     "type" TEXT NOT NULL,
     "detail" TEXT,
     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     CONSTRAINT "InvoiceEvent_pkey" PRIMARY KEY ("id")
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "Invoice_number_key" ON "Invoice"("number")`,
  `CREATE INDEX IF NOT EXISTS "Invoice_issuedAt_idx" ON "Invoice"("issuedAt")`,
  `CREATE INDEX IF NOT EXISTS "Invoice_customerName_idx" ON "Invoice"("customerName")`,
  `CREATE INDEX IF NOT EXISTS "Invoice_paymentStatus_issuedAt_idx" ON "Invoice"("paymentStatus", "issuedAt")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "Invoice_orderId_kind_key" ON "Invoice"("orderId", "kind")`,
  `CREATE INDEX IF NOT EXISTS "InvoiceItem_invoiceId_position_idx" ON "InvoiceItem"("invoiceId", "position")`,
  `CREATE INDEX IF NOT EXISTS "InvoiceEvent_invoiceId_createdAt_idx" ON "InvoiceEvent"("invoiceId", "createdAt")`,
  `DO $$ BEGIN
     ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN
     ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN
     ALTER TABLE "InvoiceEvent" ADD CONSTRAINT "InvoiceEvent_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "logs", "rolled_back_at", "started_at", "applied_steps_count")
   SELECT md5(random()::text || clock_timestamp()::text), '${CHECKSUM}', NOW(), '${MIGRATION}', NULL, NULL, NOW(), 1
   WHERE NOT EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE "migration_name" = '${MIGRATION}')`,
];

let ready: Promise<void> | null = null;

export function ensureInvoiceStorage() {
  ready ??= (async () => {
    for (const statement of statements) await prisma.$executeRawUnsafe(statement);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}
