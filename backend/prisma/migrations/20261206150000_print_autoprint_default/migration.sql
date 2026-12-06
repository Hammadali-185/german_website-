ALTER TABLE "PrintSettings" ALTER COLUMN "autoPrint" SET DEFAULT true;

INSERT INTO "PrintSettings" ("id", "autoPrint", "paper", "updatedAt")
VALUES ('default', true, 'A4', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO UPDATE SET "autoPrint" = true;
