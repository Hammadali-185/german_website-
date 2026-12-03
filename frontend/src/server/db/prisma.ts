import { PrismaClient } from "@prisma/client";
import { normalizeDatabaseUrl } from "@/server/db/normalize-database-url";

const globalForPrisma = globalThis as unknown as { __pbPrisma?: PrismaClient };

function applyNormalizedDatabaseUrl() {
  const normalized = normalizeDatabaseUrl(process.env.DATABASE_URL);
  if (normalized) {
    process.env.DATABASE_URL = normalized;
  }
}

function createPrismaClient() {
  applyNormalizedDatabaseUrl();
  return new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });
}

export const prisma = globalForPrisma.__pbPrisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.__pbPrisma = prisma;
}
