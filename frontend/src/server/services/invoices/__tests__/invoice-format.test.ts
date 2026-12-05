import { describe, expect, it } from "vitest";
import { formatEuro } from "@/lib/format";
import {
  TAX_NOTE,
  creditPrefix,
  customizationLines,
  formatInvoiceNumber,
  itemDescription,
  parseOrderNumberQuery,
  paymentAmounts,
} from "../invoice-format";

describe("invoice formatting", () => {
  it("builds a stable German invoice number", () => {
    expect(formatInvoiceNumber("RE", 2026, 7)).toBe("RE-2026-0007");
    expect(formatInvoiceNumber("re nr!", 2026, 12)).toBe("renr-2026-0012");
    expect(creditPrefix("RE")).toBe("RE-GS");
  });

  it("keeps unpaid PayPal pending and only marks paid when the status is PAID", () => {
    expect(paymentAmounts(1250, "PENDING")).toEqual({ amountPaidCents: 0, balanceCents: 1250 });
    expect(paymentAmounts(1250, "UNPAID")).toEqual({ amountPaidCents: 0, balanceCents: 1250 });
    expect(paymentAmounts(1250, "PAID")).toEqual({ amountPaidCents: 1250, balanceCents: 0 });
    expect(paymentAmounts(0, "UNPAID")).toEqual({ amountPaidCents: 0, balanceCents: 0 });
  });

  it("formats currency in German and keeps the tax note honest", () => {
    expect(formatEuro(1250)).toBe("12,50\u00a0€");
    expect(TAX_NOTE).toContain("nicht hinterlegt");
  });

  it("reads order numbers and item customizations", () => {
    expect(parseOrderNumberQuery("PB-0004")).toBe(4);
    expect(parseOrderNumberQuery("12")).toBe(12);
    expect(parseOrderNumberQuery("anna@example.com")).toBeNull();
    expect(customizationLines({ choices: [{ label: "Groß" }], extras: [{ name: "Käse", quantity: 2 }] })).toEqual(["Groß", "Käse × 2"]);
    expect(itemDescription({
      productName: "Pizza Margherita",
      variantLabel: "32 cm",
      variantDetail: "",
      customizationJson: { extras: [{ name: "Oliven", quantity: 1 }] },
    })).toBe("Pizza Margherita\n32 cm\nOliven");
  });
});
