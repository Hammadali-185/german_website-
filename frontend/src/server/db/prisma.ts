import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { __pbPrisma?: PrismaClient };

export const prisma =
  globalForPrisma.__pbPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.__pbPrisma = prisma;
}
