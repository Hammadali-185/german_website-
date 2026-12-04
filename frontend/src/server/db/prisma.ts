import { PrismaClient } from "@prisma/client";
import {
  inspectDatabaseUrl,
  normalizeDatabaseUrl,
} from "@/server/db/normalize-database-url";

const globalForPrisma = globalThis as unknown as {
  __pbPrisma?: PrismaClient;
  __pbDbUrlDiagLogged?: boolean;
};

function resolveDatabaseUrl(): string {
  const raw = process.env.DATABASE_URL;
  const before = inspectDatabaseUrl(raw);
  const normalized = normalizeDatabaseUrl(raw);
  const after = inspectDatabaseUrl(normalized);

  if (!globalForPrisma.__pbDbUrlDiagLogged) {
    globalForPrisma.__pbDbUrlDiagLogged = true;
    console.info("[db] DATABASE_URL structure", {
      before: {
        length: before.length,
        protocol: before.protocol,
        hasWrappingQuotes: before.hasWrappingQuotes,
        hasWhitespace: before.hasWhitespace,
        hasChannelBinding: before.hasChannelBinding,
        hasPoolerHost: before.hasPoolerHost,
        hasNeonHost: before.hasNeonHost,
        hasLocalhostHost: before.hasLocalhostHost,
        hasUserInfo: before.hasUserInfo,
        hasExplicitPort: before.hasExplicitPort,
        parseIssue: before.parseIssue,
      },
      after: {
        port: after.port,
        queryKeys: after.queryKeys,
        hasChannelBinding: after.hasChannelBinding,
        hasPoolerHost: after.hasPoolerHost,
        hasNeonHost: after.hasNeonHost,
        hasLocalhostHost: after.hasLocalhostHost,
        hasUserInfo: after.hasUserInfo,
        parseIssue: after.parseIssue,
      },
      vercel: process.env.VERCEL === "1",
    });
  }

  if (!normalized) {
    throw new Error("DATABASE_URL is missing or empty.");
  }
  if (after.parseIssue) {
    throw new Error(after.parseIssue);
  }

  process.env.DATABASE_URL = normalized;
  return normalized;
}

function createPrismaClient() {
  const url = resolveDatabaseUrl();
  return new PrismaClient({
    datasources: { db: { url } },
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });
}

/**
 * Lazy singleton — avoid constructing Prisma at import time before env is ready.
 * Production also caches on globalThis to reuse connections across warm invokes.
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const client = (globalForPrisma.__pbPrisma ??= createPrismaClient());
    const value = Reflect.get(client, prop, receiver);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
