import { describe, expect, it } from "vitest";
import { loadBackendEnv } from "./load-backend-env";

loadBackendEnv();

const { describePaymentMethods } = await import("@/server/services/payments/payment-methods");
const { assertPaymentReady } = await import("@/server/services/payments/payments.service");

describe("Next cash-only payment policy", () => {
  it("keeps only CASH available even when PayPal receiver email is configured", () => {
    const methods = describePaymentMethods({
      paypalReceiverEmail: "someone@example.com",
      card: true,
      sofort: true,
    });
    expect(methods.find((m) => m.method === "CASH")?.available).toBe(true);
    expect(methods.find((m) => m.method === "PAYPAL")?.available).toBe(false);
    expect(methods.find((m) => m.method === "CARD")?.available).toBe(false);
    expect(methods.find((m) => m.method === "SOFORT")?.available).toBe(false);
  });

  it("rejects PAYPAL/CARD/SOFORT via assertPaymentReady", () => {
    expect(() => assertPaymentReady("PAYPAL")).toThrow(/PayPal|nicht verfügbar|nicht konfiguriert/i);
    expect(() => assertPaymentReady("CARD")).toThrow();
    expect(() => assertPaymentReady("SOFORT")).toThrow();
    expect(() => assertPaymentReady("CASH")).not.toThrow();
  });
});
