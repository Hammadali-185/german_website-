import { beforeAll, describe, expect, it } from "vitest";
import { loadBackendEnv } from "./load-backend-env";

loadBackendEnv();

const { prisma } = await import("@/server/db/prisma");
const { consumeRateLimit } = await import("@/server/middleware/rateLimit");

describe("RateLimitBucket dependency", () => {
  beforeAll(async () => {
    await prisma.$queryRaw`SELECT 1`;
  });

  it("does not throw when RateLimitBucket is missing (fail-open)", async () => {
    await expect(
      consumeRateLimit({ key: `audit-fail-open-${Date.now()}`, limit: 1000, windowMs: 60_000 }),
    ).resolves.toBeUndefined();
  });

  it("reports whether RateLimitBucket table exists", async () => {
    const rows = await prisma.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'RateLimitBucket'
      ) AS "exists"
    `;
    expect(typeof rows[0]?.exists).toBe("boolean");
    console.log("AUDIT_RATE_LIMIT_TABLE_EXISTS", rows[0]?.exists);
  });
});
