import { describe, expect, it } from "vitest";
import { promisedAtFor } from "../promise";

describe("promisedAtFor", () => {
  const createdAt = new Date("2026-12-05T12:00:00.000Z");

  it("returns null when preparation minutes are unset", () => {
    expect(
      promisedAtFor({
        createdAt,
        fulfillment: "PICKUP",
        distanceKm: null,
        preparationMinutes: null,
        deliveryMinutesPerKm: 2,
      }),
    ).toBeNull();
  });

  it("uses only preparation minutes for pickup", () => {
    const promised = promisedAtFor({
      createdAt,
      fulfillment: "PICKUP",
      distanceKm: 4,
      preparationMinutes: 20,
      deliveryMinutesPerKm: 2,
    });
    expect(promised?.toISOString()).toBe("2026-12-05T12:20:00.000Z");
  });

  it("adds travel minutes for delivery", () => {
    const promised = promisedAtFor({
      createdAt,
      fulfillment: "DELIVERY",
      distanceKm: 3.2,
      preparationMinutes: 20,
      deliveryMinutesPerKm: 2,
    });
    // ceil(3.2 * 2) = 7 travel minutes
    expect(promised?.toISOString()).toBe("2026-12-05T12:27:00.000Z");
  });

  it("returns null for delivery when distance or minutes-per-km is missing", () => {
    expect(
      promisedAtFor({
        createdAt,
        fulfillment: "DELIVERY",
        distanceKm: null,
        preparationMinutes: 20,
        deliveryMinutesPerKm: 2,
      }),
    ).toBeNull();
    expect(
      promisedAtFor({
        createdAt,
        fulfillment: "DELIVERY",
        distanceKm: 2,
        preparationMinutes: 20,
        deliveryMinutesPerKm: null,
      }),
    ).toBeNull();
  });
});
