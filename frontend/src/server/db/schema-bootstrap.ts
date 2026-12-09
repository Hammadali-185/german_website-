import { createHash } from "node:crypto";
import { prisma } from "@/server/db/prisma";

const createMarkerTable = `CREATE TABLE IF NOT EXISTS "SchemaBootstrap" (
  "name" TEXT NOT NULL,
  "hash" TEXT NOT NULL,
  "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SchemaBootstrap_pkey" PRIMARY KEY ("name")
)`;

/**
 * Idempotent runtime DDL, applied once per change to `statements` instead of on every serverless cold start.
 * The statements take table locks (some on "Order"), so replaying dozens of them per new instance
 * made the first checkout after idle take seconds.
 */
export function schemaBootstrap(name: string, statements: string[]) {
  const hash = createHash("sha256").update(statements.join("\n;\n")).digest("hex");
  let ready: Promise<void> | null = null;

  async function alreadyApplied() {
    try {
      const rows = await prisma.$queryRaw<Array<{ hash: string }>>`
        SELECT "hash" FROM "SchemaBootstrap" WHERE "name" = ${name} LIMIT 1
      `;
      return rows[0]?.hash === hash;
    } catch {
      // Marker table not created yet: fall through and apply.
      return false;
    }
  }

  async function apply() {
    if (await alreadyApplied()) return;
    await prisma.$executeRawUnsafe(createMarkerTable);
    for (const statement of statements) await prisma.$executeRawUnsafe(statement);
    await prisma.$executeRaw`
      INSERT INTO "SchemaBootstrap" ("name", "hash", "appliedAt")
      VALUES (${name}, ${hash}, NOW())
      ON CONFLICT ("name") DO UPDATE SET "hash" = EXCLUDED."hash", "appliedAt" = EXCLUDED."appliedAt"
    `;
  }

  return function ensure() {
    ready ??= apply().catch((error) => {
      ready = null;
      throw error;
    });
    return ready;
  };
}
