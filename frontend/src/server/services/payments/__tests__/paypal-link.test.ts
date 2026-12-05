import { describe, expect, it } from "vitest";
import { loadBackendEnv } from "@/server/__tests__/load-backend-env";

loadBackendEnv();

const { buildPaypalPaymentLink } = await import("../payments.service");

describe("buildPaypalPaymentLink", () => {
  it("appends amount to a paypal.me base link", () => {
    expect(
      buildPaypalPaymentLink({
        amountCents: 600,
        paymentLink: "https://www.paypal.com/paypalme/pizzablitz",
        receiverEmail: "shop@example.com",
      }),
    ).toBe("https://www.paypal.com/paypalme/pizzablitz/6.00");
  });

  it("builds an email checkout link when only the receiver email is available", () => {
    const link = buildPaypalPaymentLink({
      amountCents: 1999,
      receiverEmail: "shop@example.com",
      itemName: "PB-0007",
      paymentLink: "",
      meUsername: "",
    });
    expect(link).toContain("https://www.paypal.com/cgi-bin/webscr?");
    expect(link).toContain("business=shop%40example.com");
    expect(link).toContain("amount=19.99");
    expect(link).toContain("currency_code=EUR");
  });

  it("omits amount from email checkout links when amount is zero", () => {
    const link = buildPaypalPaymentLink({
      amountCents: 0,
      receiverEmail: "shop@example.com",
      paymentLink: "",
      meUsername: "",
    });
    expect(link).toContain("business=shop%40example.com");
    expect(link).not.toContain("amount=");
  });
});
