import { prisma } from "@/server/db/prisma";

const statements = [
  `DO $$ BEGIN
     CREATE TYPE "PrintJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'SUBMITTED', 'PRINTED', 'FAILED');
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN
     CREATE TYPE "PrintPaper" AS ENUM ('A4', 'ROLL_80', 'ROLL_58');
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN
     ALTER TYPE "PrintPaper" ADD VALUE IF NOT EXISTS 'ROLL_58';
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `CREATE TABLE IF NOT EXISTS "PrintSettings" (
     "id" TEXT NOT NULL DEFAULT 'default',
     "autoPrint" BOOLEAN NOT NULL DEFAULT true,
     "paper" "PrintPaper" NOT NULL DEFAULT 'ROLL_80',
     "defaultPrinterId" TEXT,
     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     CONSTRAINT "PrintSettings_pkey" PRIMARY KEY ("id")
   )`,
  `CREATE TABLE IF NOT EXISTS "PrintAgent" (
     "id" TEXT NOT NULL,
     "name" TEXT NOT NULL,
     "tokenHash" TEXT NOT NULL,
     "tokenPrefix" TEXT NOT NULL,
     "revokedAt" TIMESTAMP(3),
     "lastSeenAt" TIMESTAMP(3),
     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     "updatedAt" TIMESTAMP(3) NOT NULL,
     CONSTRAINT "PrintAgent_pkey" PRIMARY KEY ("id")
   )`,
  `CREATE TABLE IF NOT EXISTS "PrintDevice" (
     "id" TEXT NOT NULL,
     "agentId" TEXT NOT NULL,
     "windowsName" TEXT NOT NULL,
     "online" BOOLEAN NOT NULL DEFAULT false,
     "lastSeenAt" TIMESTAMP(3),
     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     "updatedAt" TIMESTAMP(3) NOT NULL,
     CONSTRAINT "PrintDevice_pkey" PRIMARY KEY ("id")
   )`,
  `CREATE TABLE IF NOT EXISTS "PrintIntent" (
     "id" TEXT NOT NULL,
     "orderId" TEXT NOT NULL,
     "dedupeKey" TEXT NOT NULL DEFAULT 'AUTO',
     "processedAt" TIMESTAMP(3),
     "lastError" TEXT,
     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     CONSTRAINT "PrintIntent_pkey" PRIMARY KEY ("id")
   )`,
  `CREATE TABLE IF NOT EXISTS "PrintJob" (
     "id" TEXT NOT NULL,
     "invoiceId" TEXT,
     "orderId" TEXT,
     "printerId" TEXT,
     "dedupeKey" TEXT NOT NULL,
     "status" "PrintJobStatus" NOT NULL DEFAULT 'PENDING',
     "paper" "PrintPaper" NOT NULL DEFAULT 'ROLL_80',
     "attempts" INTEGER NOT NULL DEFAULT 0,
     "maxAttempts" INTEGER NOT NULL DEFAULT 5,
     "lastError" TEXT,
     "claimToken" TEXT,
     "claimedByAgentId" TEXT,
     "documentName" TEXT NOT NULL DEFAULT '',
     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     "updatedAt" TIMESTAMP(3) NOT NULL,
     "processingStartedAt" TIMESTAMP(3),
     "submittedAt" TIMESTAMP(3),
     "printedAt" TIMESTAMP(3),
     CONSTRAINT "PrintJob_pkey" PRIMARY KEY ("id")
   )`,
  `ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "claimedByAgentId" TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "PrintAgent_tokenHash_key" ON "PrintAgent"("tokenHash")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "PrintDevice_agentId_windowsName_key" ON "PrintDevice"("agentId", "windowsName")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "PrintIntent_orderId_dedupeKey_key" ON "PrintIntent"("orderId", "dedupeKey")`,
  `CREATE INDEX IF NOT EXISTS "PrintIntent_processedAt_createdAt_idx" ON "PrintIntent"("processedAt", "createdAt")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "PrintJob_invoiceId_dedupeKey_key" ON "PrintJob"("invoiceId", "dedupeKey")`,
  `CREATE INDEX IF NOT EXISTS "PrintJob_status_createdAt_idx" ON "PrintJob"("status", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "PrintJob_orderId_createdAt_idx" ON "PrintJob"("orderId", "createdAt")`,
  `DO $$ BEGIN
     ALTER TABLE "PrintDevice" ADD CONSTRAINT "PrintDevice_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "PrintAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN
     ALTER TABLE "PrintIntent" ADD CONSTRAINT "PrintIntent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN
     ALTER TABLE "PrintJob" ADD CONSTRAINT "PrintJob_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN
     ALTER TABLE "PrintJob" ADD CONSTRAINT "PrintJob_printerId_fkey" FOREIGN KEY ("printerId") REFERENCES "PrintDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `ALTER TABLE "PrintSettings" ALTER COLUMN "autoPrint" SET DEFAULT true`,
  `ALTER TABLE "PrintSettings" ALTER COLUMN "paper" SET DEFAULT 'ROLL_80'`,
  `ALTER TABLE "PrintSettings" ADD COLUMN IF NOT EXISTS "printerModel" TEXT NOT NULL DEFAULT 'VRETTI_V330M'`,
  `ALTER TABLE "PrintSettings" ADD COLUMN IF NOT EXISTS "receiptHeader" TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE "PrintJob" ALTER COLUMN "paper" SET DEFAULT 'ROLL_80'`,
  `UPDATE "PrintSettings" SET "paper" = 'ROLL_80' WHERE "paper" = 'A4'`,
  `CREATE TABLE IF NOT EXISTS "PrintPairingSession" (
     "id" TEXT NOT NULL,
     "computerName" TEXT NOT NULL,
     "pairingCodeHash" TEXT NOT NULL,
     "claimTokenHash" TEXT NOT NULL,
     "expiresAt" TIMESTAMP(3) NOT NULL,
     "approvedAt" TIMESTAMP(3),
     "consumedAt" TIMESTAMP(3),
     "agentId" TEXT,
     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
     CONSTRAINT "PrintPairingSession_pkey" PRIMARY KEY ("id")
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "PrintPairingSession_pairingCodeHash_key" ON "PrintPairingSession"("pairingCodeHash")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "PrintPairingSession_claimTokenHash_key" ON "PrintPairingSession"("claimTokenHash")`,
  `CREATE INDEX IF NOT EXISTS "PrintPairingSession_expiresAt_idx" ON "PrintPairingSession"("expiresAt")`,
  `DO $$ BEGIN
     ALTER TABLE "PrintPairingSession" ADD CONSTRAINT "PrintPairingSession_agentId_fkey"
       FOREIGN KEY ("agentId") REFERENCES "PrintAgent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
];

let ready: Promise<void> | null = null;

export function ensurePrintStorage() {
  ready ??= (async () => {
    for (const statement of statements) await prisma.$executeRawUnsafe(statement);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}
