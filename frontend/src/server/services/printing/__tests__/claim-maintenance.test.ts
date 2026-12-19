import { describe, expect, it } from "vitest";
import { CLAIM_MAINTENANCE_MS, claimMaintenanceDue } from "../print.service";

describe("claim maintenance", () => {
  it("runs on the first poll and then at most once a minute", () => {
    expect(CLAIM_MAINTENANCE_MS).toBe(60_000);
    expect(claimMaintenanceDue(1_000, 0)).toBe(true);
    expect(claimMaintenanceDue(30_000, 1_000)).toBe(false);
    expect(claimMaintenanceDue(61_000, 1_000)).toBe(true);
  });
});
