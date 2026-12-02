import { canTransitionOrderStatus, adminStatusChoices } from "@pizzablitz/shared";
import { describe, expect, it } from "vitest";

describe("order status transitions", () => {
  it("allows the kitchen flow and reject/cancel from open states", () => {
    expect(canTransitionOrderStatus("PENDING", "ACCEPTED")).toBe(true);
    expect(canTransitionOrderStatus("PENDING", "PREPARING")).toBe(true);
    expect(canTransitionOrderStatus("PENDING", "REJECTED")).toBe(true);
    expect(canTransitionOrderStatus("PREPARING", "OUT_FOR_DELIVERY")).toBe(true);
    expect(canTransitionOrderStatus("OUT_FOR_DELIVERY", "COMPLETED")).toBe(true);
  });

  it("locks terminal statuses", () => {
    expect(canTransitionOrderStatus("COMPLETED", "PENDING")).toBe(false);
    expect(canTransitionOrderStatus("COMPLETED", "CANCELLED")).toBe(false);
    expect(canTransitionOrderStatus("REJECTED", "ACCEPTED")).toBe(false);
    expect(canTransitionOrderStatus("CANCELLED", "PREPARING")).toBe(false);
    expect(adminStatusChoices("COMPLETED")).toHaveLength(1);
    expect(adminStatusChoices("COMPLETED")[0]?.value).toBe("COMPLETED");
  });

  it("treats same status as allowed", () => {
    expect(canTransitionOrderStatus("PREPARING", "PREPARING")).toBe(true);
  });
});
