import { PrismaClient } from "@prisma/client";
import {
  inspectDatabaseUrl,
  normalizeDatabaseUrl,
} from "@/server/db/normalize-database-url";

const globalForPrisma = globalThis as unknown as {
  __pbPrisma?: PrismaClient;
  __pbDbUrlDiagLogged?: boolean;
};

/**
 * Neon’s pooled host (PgBouncer) drops interactive transactions under load → Prisma P2028.
 * Prefer DIRECT_URL / a non-pooler URL for the runtime client when available.
 */
function resolveDatabaseUrl(): string {
  const rawPooled = process.env.DATABASE_URL;
  const rawDirect = process.env.DIRECT_URL || process.env.direct_url;
  const pooled = normalizeDatabaseUrl(rawPooled);
  const configuredDirect = normalizeDatabaseUrl(rawDirect);
  // Neon pooled hosts look like ep-…-pooler.…; the matching direct host drops "-pooler".
  const derivedDirect =
    pooled && /pooler\./i.test(pooled)
      ? normalizeDatabaseUrl(pooled.replace(/-pooler\./i, "."))
      : undefined;
  const direct = configuredDirect || derivedDirect;
  const pooledInfo = inspectDatabaseUrl(pooled);

  let chosen = pooled;
  let chosenSource: "DATABASE_URL" | "DIRECT_URL" | "DERIVED_DIRECT" = "DATABASE_URL";
  if (configuredDirect && !inspectDatabaseUrl(configuredDirect).hasPoolerHost) {
    chosen = configuredDirect;
    chosenSource = "DIRECT_URL";
  } else if (pooled && !pooledInfo.hasPoolerHost) {
    chosen = pooled;
    chosenSource = "DATABASE_URL";
  } else if (derivedDirect && !inspectDatabaseUrl(derivedDirect).hasPoolerHost) {
    chosen = derivedDirect;
    chosenSource = "DERIVED_DIRECT";
  } else if (direct) {
    chosen = direct;
    chosenSource = configuredDirect ? "DIRECT_URL" : "DERIVED_DIRECT";
  }

  const before = inspectDatabaseUrl(rawPooled);
  const after = inspectDatabaseUrl(chosen);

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
      chosenSource,
      vercel: process.env.VERCEL === "1",
    });
  }

  if (!chosen) {
    throw new Error("DATABASE_URL is missing or empty.");
  }
  if (after.parseIssue) {
    throw new Error(after.parseIssue);
  }

  process.env.DATABASE_URL = chosen;
  return chosen;
}

function createPrismaClient() {
  const url = resolveDatabaseUrl();
  return new PrismaClient({
    datasources: { db: { url } },
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
    transactionOptions: {
      maxWait: 10_000,
      timeout: 20_000,
    },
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
