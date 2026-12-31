import { describe, expect, it, beforeEach } from "vitest";
import {
  PRINT_IDLE_DB_MS,
  markPrintWorkPending,
  notePrintClaimResult,
  resetPrintIdleState,
  shouldQueryDatabaseForClaim,
} from "../print-idle";

describe("print idle database checks", () => {
  beforeEach(() => {
    resetPrintIdleState();
  });

  it("queries the database on the first claim and after new print work", () => {
    expect(shouldQueryDatabaseForClaim(1_000)).toBe(true);
    notePrintClaimResult({ job: null, waiting: "EMPTY" });
    expect(shouldQueryDatabaseForClaim(Date.now() + 1_000)).toBe(false);
    markPrintWorkPending();
    expect(shouldQueryDatabaseForClaim()).toBe(true);
  });

  it("checks the database again after the idle window so Neon can sleep in between", () => {
    notePrintClaimResult({ job: null, waiting: "EMPTY" });
    const start = Date.now();
    expect(shouldQueryDatabaseForClaim(start + PRINT_IDLE_DB_MS - 1)).toBe(false);
    expect(shouldQueryDatabaseForClaim(start + PRINT_IDLE_DB_MS)).toBe(true);
  });

  it("checks the database as soon as the print window starts", async () => {
    const { notePrintServiceWindow } = await import("../print-idle");
    notePrintClaimResult({ job: null, waiting: "EMPTY" });
    notePrintServiceWindow(false);
    expect(shouldQueryDatabaseForClaim()).toBe(false);
    notePrintServiceWindow(true);
    expect(shouldQueryDatabaseForClaim()).toBe(true);
  });
});
