import { describe, expect, it } from "vitest";
import { consumeMemoryRateLimit } from "@/server/middleware/rateLimit";

describe("memory rate limit", () => {
  it("allows requests inside the window and rejects the overflow", () => {
    const key = `memory-${Date.now()}`;
    consumeMemoryRateLimit({ key, limit: 2, windowMs: 60_000 });
    consumeMemoryRateLimit({ key, limit: 2, windowMs: 60_000 });
    expect(() => consumeMemoryRateLimit({ key, limit: 2, windowMs: 60_000 })).toThrow(/Zu viele Anfragen/);
  });
});
