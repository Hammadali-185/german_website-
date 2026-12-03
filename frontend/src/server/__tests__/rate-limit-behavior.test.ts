import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/server/utils/http";

const queryRaw = vi.fn();
const executeRaw = vi.fn();

vi.mock("@/server/db/prisma", () => ({
  prisma: {
    $queryRaw: (...args: unknown[]) => queryRaw(...args),
    $executeRaw: (...args: unknown[]) => executeRaw(...args),
  },
}));

const { consumeRateLimit } = await import("@/server/middleware/rateLimit");

describe("RateLimitBucket runtime behavior", () => {
  beforeEach(() => {
    queryRaw.mockReset();
    executeRaw.mockReset();
  });

  it("fails open on unexpected database errors", async () => {
    queryRaw.mockRejectedValueOnce(new Error("connection reset"));
    await expect(
      consumeRateLimit({ key: "unit-db-error", limit: 2, windowMs: 60_000 }),
    ).resolves.toBeUndefined();
  });

  it("allows the first request in a window and inserts count=1", async () => {
    queryRaw.mockResolvedValueOnce([]);
    executeRaw.mockResolvedValueOnce(1);
    await expect(
      consumeRateLimit({ key: "unit-first", limit: 2, windowMs: 60_000 }),
    ).resolves.toBeUndefined();
    expect(executeRaw).toHaveBeenCalledTimes(1);
  });

  it("resets an expired bucket then allows", async () => {
    queryRaw.mockResolvedValueOnce([{ count: 99, resetAt: new Date(Date.now() - 1000) }]);
    executeRaw.mockResolvedValueOnce(1);
    await expect(
      consumeRateLimit({ key: "unit-expired", limit: 2, windowMs: 60_000 }),
    ).resolves.toBeUndefined();
  });

  it("enforces the limit after shared increments (multi-instance style)", async () => {
    const future = new Date(Date.now() + 60_000);
    // Instance A: existing count 2, limit 2 → after increment 3 → 429
    queryRaw
      .mockResolvedValueOnce([{ count: 2, resetAt: future }])
      .mockResolvedValueOnce([{ count: 3 }]);

    await expect(
      consumeRateLimit({ key: "unit-shared", limit: 2, windowMs: 60_000 }),
    ).rejects.toMatchObject({ status: 429, code: "RATE_LIMIT" });

    // Instance B: existing count 1, limit 2 → after increment 2 → allow
    queryRaw
      .mockResolvedValueOnce([{ count: 1, resetAt: future }])
      .mockResolvedValueOnce([{ count: 2 }]);
    await expect(
      consumeRateLimit({ key: "unit-shared", limit: 2, windowMs: 60_000 }),
    ).resolves.toBeUndefined();
  });

  it("rethrows HttpError from the limiter path", async () => {
    const future = new Date(Date.now() + 60_000);
    queryRaw.mockResolvedValueOnce([{ count: 5, resetAt: future }]).mockResolvedValueOnce([{ count: 6 }]);
    await expect(consumeRateLimit({ key: "unit-http", limit: 5, windowMs: 60_000 })).rejects.toBeInstanceOf(
      HttpError,
    );
  });
});
