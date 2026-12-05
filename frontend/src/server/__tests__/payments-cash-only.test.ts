import { describe, expect, it } from "vitest";
import { loadBackendEnv } from "./load-backend-env";

loadBackendEnv();

const { describePaymentMethods } = await import("@/server/services/payments/payment-methods");
const { assertPaymentReady, buildPaypalPaymentLink } = await import("@/server/services/payments/payments.service");

describe("payment methods policy", () => {
  it("enables PayPal when a receiver email is configured", () => {
    const methods = describePaymentMethods({
      paypalReceiverEmail: "someone@example.com",
      paypalPaymentLink: "https://www.paypal.com/paypalme/pizzablitz",
      card: true,
      sofort: true,
    });
    expect(methods.find((m) => m.method === "CASH")?.available).toBe(true);
    expect(methods.find((m) => m.method === "PAYPAL")?.available).toBe(true);
    expect(methods.find((m) => m.method === "PAYPAL")?.paymentLink).toContain("paypalme");
    expect(methods.find((m) => m.method === "CARD")).toBeUndefined();
    expect(methods.find((m) => m.method === "SOFORT")?.available).toBe(false);
  });

  it("keeps PayPal unavailable without configuration", () => {
    const methods = describePaymentMethods({
      paypalReceiverEmail: "",
      card: false,
      sofort: false,
    });
    expect(methods.find((m) => m.method === "PAYPAL")?.available).toBe(false);
  });

  it("builds a paypal.me link with the order amount", () => {
    expect(
      buildPaypalPaymentLink({
        amountCents: 1250,
        meUsername: "pizzablitz",
        receiverEmail: "someone@example.com",
      }),
    ).toBe("https://www.paypal.com/paypalme/pizzablitz/12.50");
  });

  it("rejects CARD/SOFORT via assertPaymentReady while allowing CASH", () => {
    expect(() => assertPaymentReady("CARD")).toThrow();
    expect(() => assertPaymentReady("SOFORT")).toThrow();
    expect(() => assertPaymentReady("CASH")).not.toThrow();
  });
});
