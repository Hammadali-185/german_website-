import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";

type LimitOptions = {
  key: string;
  limit: number;
  windowMs: number;
};

/**
 * Database-backed rate limit shared across Vercel isolates.
 * Uses RateLimitBucket when present; fails open if the additive migration is not applied yet.
 */
export async function consumeRateLimit({ key, limit, windowMs }: LimitOptions) {
  const now = new Date();
  try {
    const rows = await prisma.$queryRaw<Array<{ count: number; resetAt: Date }>>`
      SELECT "count", "resetAt" FROM "RateLimitBucket" WHERE "key" = ${key} LIMIT 1
    `;
    const existing = rows[0];
    if (!existing || existing.resetAt.getTime() <= now.getTime()) {
      const resetAt = new Date(now.getTime() + windowMs);
      await prisma.$executeRaw`
        INSERT INTO "RateLimitBucket" ("key", "count", "resetAt")
        VALUES (${key}, 1, ${resetAt})
        ON CONFLICT ("key") DO UPDATE SET "count" = 1, "resetAt" = ${resetAt}
      `;
      return;
    }
    const updated = await prisma.$queryRaw<Array<{ count: number }>>`
      UPDATE "RateLimitBucket" SET "count" = "count" + 1 WHERE "key" = ${key} RETURNING "count"
    `;
    if ((updated[0]?.count ?? 0) > limit) {
      throw new HttpError(429, "Zu viele Anfragen. Bitte später erneut versuchen.", "RATE_LIMIT");
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.warn("[rateLimit] unavailable, allowing request:", error);
  }
}

const memoryBuckets = new Map<string, { count: number; resetAt: number }>();

/** In-process limit for high-frequency print-agent polls. Avoids a Neon write on every heartbeat. */
export function consumeMemoryRateLimit({ key, limit, windowMs }: LimitOptions) {
  const now = Date.now();
  const existing = memoryBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    memoryBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  existing.count += 1;
  if (existing.count > limit) {
    throw new HttpError(429, "Zu viele Anfragen. Bitte später erneut versuchen.", "RATE_LIMIT");
  }
}

export function clientKey(req: Request, suffix: string) {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || "unknown";
  return `${suffix}:${ip}`;
}
