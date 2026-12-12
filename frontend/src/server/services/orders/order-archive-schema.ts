import { schemaBootstrap } from "@/server/db/schema-bootstrap";

const statements = [
  `DO $$ BEGIN
    CREATE TYPE "OrderSource" AS ENUM ('WEBSITE', 'PHONE', 'WALK_IN');
  EXCEPTION
    WHEN duplicate_object THEN NULL;
  END $$`,
  `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "source" "OrderSource" NOT NULL DEFAULT 'WEBSITE'`,
  `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3)`,
  `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "archivedByUserId" TEXT`,
  `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "archiveReason" TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "customerId" TEXT`,
  `CREATE INDEX IF NOT EXISTS "Order_archivedAt_createdAt_idx" ON "Order" ("archivedAt", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "Order_source_createdAt_idx" ON "Order" ("source", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "Order_customerId_createdAt_idx" ON "Order" ("customerId", "createdAt")`,
  `CREATE TABLE IF NOT EXISTS "Customer" (
    "id" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "phoneKey" TEXT,
    "email" TEXT NOT NULL DEFAULT '',
    "emailKey" TEXT NOT NULL DEFAULT '',
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "Customer_phoneKey_key" ON "Customer" ("phoneKey")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "Customer_userId_key" ON "Customer" ("userId")`,
  `CREATE INDEX IF NOT EXISTS "Customer_emailKey_idx" ON "Customer" ("emailKey")`,
  `CREATE INDEX IF NOT EXISTS "Customer_lastName_firstName_idx" ON "Customer" ("lastName", "firstName")`,
  `CREATE TABLE IF NOT EXISTS "CustomerAddress" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "street" TEXT NOT NULL,
    "houseNumber" TEXT NOT NULL DEFAULT '',
    "postalCode" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT '',
    "extra" TEXT NOT NULL DEFAULT '',
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerAddress_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX IF NOT EXISTS "CustomerAddress_customerId_idx" ON "CustomerAddress" ("customerId")`,
  `CREATE INDEX IF NOT EXISTS "CustomerAddress_postalCode_idx" ON "CustomerAddress" ("postalCode")`,
  `CREATE INDEX IF NOT EXISTS "CustomerAddress_street_idx" ON "CustomerAddress" ("street")`,
  `CREATE TABLE IF NOT EXISTS "ArchiveSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ArchiveSession_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "ArchiveSession_tokenHash_key" ON "ArchiveSession" ("tokenHash")`,
  `CREATE INDEX IF NOT EXISTS "ArchiveSession_userId_expiresAt_idx" ON "ArchiveSession" ("userId", "expiresAt")`,
  `CREATE TABLE IF NOT EXISTS "ArchiveAudit" (
    "id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actorUserId" TEXT,
    "orderId" TEXT,
    "orderPublicNumber" INTEGER,
    "detail" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ArchiveAudit_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX IF NOT EXISTS "ArchiveAudit_createdAt_idx" ON "ArchiveAudit" ("createdAt")`,
  `CREATE INDEX IF NOT EXISTS "ArchiveAudit_orderId_idx" ON "ArchiveAudit" ("orderId")`,
  `DO $$ BEGIN
    ALTER TABLE "Order" ADD CONSTRAINT "Order_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$`,
  `DO $$ BEGIN
    ALTER TABLE "Order" ADD CONSTRAINT "Order_archivedByUserId_fkey" FOREIGN KEY ("archivedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$`,
  `DO $$ BEGIN
    ALTER TABLE "Customer" ADD CONSTRAINT "Customer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$`,
  `DO $$ BEGIN
    ALTER TABLE "CustomerAddress" ADD CONSTRAINT "CustomerAddress_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$`,
  `DO $$ BEGIN
    ALTER TABLE "ArchiveSession" ADD CONSTRAINT "ArchiveSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$`,
];

export const ensureOrderArchiveStorage = schemaBootstrap("order-archive-customers", statements);
