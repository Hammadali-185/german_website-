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
  const normalized = normalizeDatabaseUrl(raw);
  if (!normalized) {
    throw new Error("DATABASE_URL is missing or empty.");
  }

  // Always publish the normalized value for any reader of process.env.
  process.env.DATABASE_URL = normalized;

  if (!globalForPrisma.__pbDbUrlDiagLogged) {
    globalForPrisma.__pbDbUrlDiagLogged = true;
    const before = inspectDatabaseUrl(raw);
    const after = inspectDatabaseUrl(normalized);
    // Non-sensitive only — never log userinfo or the full URL.
    console.info("[db] DATABASE_URL structure", {
      before: {
        length: before.length,
        protocol: before.protocol,
        hasWrappingQuotes: before.hasWrappingQuotes,
        hasWhitespace: before.hasWhitespace,
        hasChannelBinding: before.hasChannelBinding,
        hasPoolerHost: before.hasPoolerHost,
        hasNeonHost: before.hasNeonHost,
        hasExplicitPort: before.hasExplicitPort,
        parseIssue: before.parseIssue,
      },
      after: {
        port: after.port,
        queryKeys: after.queryKeys,
        hasChannelBinding: after.hasChannelBinding,
        hasPoolerHost: after.hasPoolerHost,
        parseIssue: after.parseIssue,
      },
    });
  }

  return normalized;
}

function createPrismaClient() {
  const url = resolveDatabaseUrl();
  // Pass url explicitly so Prisma never binds a stale/raw env snapshot.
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
