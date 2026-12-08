-- Thermal POS receipts use ROLL_80 by default. A4 invoices remain a separate manual document.
DO $$ BEGIN
  ALTER TYPE "PrintPaper" ADD VALUE IF NOT EXISTS 'ROLL_58';
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "PrintSettings" ALTER COLUMN "paper" SET DEFAULT 'ROLL_80';
ALTER TABLE "PrintJob" ALTER COLUMN "paper" SET DEFAULT 'ROLL_80';
UPDATE "PrintSettings" SET "paper" = 'ROLL_80' WHERE "paper" = 'A4';

-- Restaurant printer: Vretti V330M (80 mm, ESC/POS). Other models can be chosen in Admin → Drucker.
ALTER TABLE "PrintSettings" ADD COLUMN IF NOT EXISTS "printerModel" TEXT NOT NULL DEFAULT 'VRETTI_V330M';
