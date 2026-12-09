import { describe, expect, it } from "vitest";
import type { InvoiceView } from "@/components/admin/InvoiceDocument";
import { buildThermalReceipt, buildThermalTestReceipt, columns, money, toPrinterText, wrapText } from "../receipt-lines";

const invoice: InvoiceView = {
  id: "inv_1",
  number: "RE-2026-0042",
  kind: "INVOICE",
  status: "ISSUED",
  orderId: "ord_1",
  orderPublicNumber: 42,
  issuedAt: "2026-12-08T18:05:00.000Z",
  customerName: "Jörg Maßmann",
  customerEmail: "joerg@example.com",
  paymentMethod: "CASH",
  paymentStatus: "UNPAID",
  totalCents: 3_430,
  taxNote: "",
  businessJson: { tradeName: "Pizza Blitz", street: "Kuhngasse 1", postalCode: "76684", city: "Östringen", phone: "07253 26560" },
  customerJson: {
    phone: "0176 1234567",
    street: "Hauptstraße 2",
    postalCode: "76684",
    city: "Östringen",
    fulfillment: "DELIVERY",
    notes: "Bitte klingeln – 2. Stock, Tür links",
  },
  totalsJson: {
    subtotalCents: 3_400,
    originalSubtotalCents: 3_700,
    productDiscountCents: 300,
    discountCents: 220,
    couponCode: "BLITZ10",
    deliveryFeeCents: 250,
    totalCents: 3_430,
    amountPaidCents: 0,
    balanceCents: 3_430,
  },
  items: [
    {
      id: "it_1",
      position: 1,
      description: "Pizza Spezial Größe Familie mit extra viel Käse und Brötchen\n32 cm\nExtra Käse\nExtra Schinken\nOhne Zwiebeln",
      quantity: 2,
      unitPriceCents: 1_400,
      lineTotalCents: 2_800,
    },
    { id: "it_2", position: 2, description: "Spätzle-Pfanne", quantity: 1, unitPriceCents: 600, lineTotalCents: 600 },
  ],
  events: [],
};

describe("thermal receipt lines", () => {
  it("keeps 80 mm lines within 48 columns and 58 mm within 32", () => {
    for (const [paper, width] of [["ROLL_80", 48], ["ROLL_58", 32]] as const) {
      const receipt = buildThermalReceipt(invoice, paper);
      expect(receipt.widthChars).toBe(width);
      for (const line of receipt.lines) {
        expect(line.text.length).toBeLessThanOrEqual(line.double ? width / 2 : width);
      }
    }
  });

  it("contains order, customer, delivery and payment details from the snapshot", () => {
    const text = buildThermalReceipt(invoice, "ROLL_80").lines.map((line) => line.text).join("\n");
    expect(text).toContain("Pizza Blitz");
    expect(text).toContain("Kuhngasse 1");
    expect(text).toContain("RE-2026-0042");
    expect(text).toContain("Jörg Maßmann");
    expect(text).toContain("Tel. 0176 1234567");
    expect(text).toContain("LIEFERUNG");
    expect(text).toContain("Hauptstraße 2");
    expect(text).toContain("+ Extra Käse");
    expect(text).toContain("+ Extra Schinken");
    expect(text).toContain("Produktrabatt");
    expect(text).toContain("Rabatt (BLITZ10)");
    expect(text).toContain("Liefergebühr");
    expect(text).toMatch(/GESAMT EUR\s+34,30/);
    expect(text).toContain("Zahlung: Bar");
    expect(text).toContain("Status: Unbezahlt");
    expect(text).toContain("Bitte klingeln - 2. Stock");
    expect(text).not.toContain("€");
  });

  it("wraps long product names and right-aligns the price on the first line", () => {
    const lines = buildThermalReceipt(invoice, "ROLL_80").lines.map((line) => line.text);
    const first = lines.find((line) => line.startsWith("2x Pizza Spezial"));
    expect(first).toBeDefined();
    expect(first!.endsWith("28,00")).toBe(true);
    expect(first!.length).toBe(48);
    const index = lines.indexOf(first!);
    expect(lines[index + 1]?.startsWith("   ")).toBe(true);
  });

  it("starts add-ons on the line below the item, comma separated, and wraps only when that line is full", () => {
    const burger: InvoiceView = {
      ...invoice,
      items: [
        { id: "b", position: 1, description: "Hamburger\nKäse\nBacon", quantity: 1, unitPriceCents: 950, lineTotalCents: 950 },
        {
          id: "c",
          position: 2,
          description: "Cheeseburger\nKäse\nBacon\nJalapeños\nZwiebeln\nSpiegelei\nExtra Soße",
          quantity: 2,
          unitPriceCents: 1_100,
          lineTotalCents: 2_200,
        },
      ],
    };
    const lines = buildThermalReceipt(burger, "ROLL_80").lines.map((line) => line.text);
    const shortIndex = lines.findIndex((line) => line.startsWith("1x Hamburger"));
    expect(lines[shortIndex]).toMatch(/^1x Hamburger\s+9,50$/);
    expect(lines[shortIndex]).toHaveLength(48);
    expect(lines[shortIndex + 1]).toBe("   + Käse, + Bacon");
    const start = lines.findIndex((line) => line.startsWith("2x Cheeseburger"));
    const block = [lines[start]!, ...lines.slice(start + 1).filter((_, i, rest) => rest.slice(0, i + 1).every((l) => l.startsWith("   ")))];
    expect(block.length).toBeLessThanOrEqual(3);
    expect(block[0]!.endsWith("22,00")).toBe(true);
    expect(block.join(" ")).toContain("+ Spiegelei");
    expect(block.every((line) => line.length <= 48 && !/\+$/.test(line.trimEnd()))).toBe(true);
  });

  it("prints every line thick and the items and customer tall", () => {
    const receipt = buildThermalReceipt(invoice, "ROLL_80");
    expect(receipt.lines.every((line) => line.bold)).toBe(true);
    expect(receipt.lines.find((line) => line.text.startsWith("2x Pizza Spezial"))?.tall).toBe(true);
    expect(receipt.lines.find((line) => line.text === "Jörg Maßmann")?.tall).toBe(true);
  });

  it("does not print the order number", () => {
    const text = buildThermalReceipt(invoice, "ROLL_80").lines.map((line) => line.text).join("\n");
    expect(text).not.toMatch(/^Bestellung /m);
    expect(text).not.toMatch(/PB-?0*42\b/);
    expect(text).toContain("RE-2026-0042");
  });

  it("omits delivery address and fee for pickup", () => {
    const pickup = buildThermalReceipt(
      {
        ...invoice,
        customerJson: { ...invoice.customerJson, fulfillment: "PICKUP" },
        totalsJson: { ...invoice.totalsJson, deliveryFeeCents: 0 },
      },
      "ROLL_80",
    );
    const text = pickup.lines.map((line) => line.text).join("\n");
    expect(text).toContain("ABHOLUNG");
    expect(text).not.toContain("Hauptstraße 2");
    expect(text).not.toContain("Liefergebühr");
  });

  it("formats money and text for the printer code page", () => {
    expect(money(123456)).toBe("1.234,56");
    expect(money(-220)).toBe("-2,20");
    expect(toPrinterText("5 € – „gut“ × 2 …")).toBe('5 EUR - "gut" x 2 ...');
    expect(toPrinterText("Äpfel 🍕")).toBe("Äpfel ?");
    expect(wrapText("a".repeat(70), 32)).toEqual(["a".repeat(32), "a".repeat(32), "a".repeat(6)]);
    expect(columns("Zwischensumme", "34,00", 32)[0]).toBe(`Zwischensumme${" ".repeat(14)}34,00`);
  });

  it("builds a test slip with umlauts and the column ruler", () => {
    const test = buildThermalTestReceipt("ROLL_80", "Vretti V330M");
    const text = test.lines.map((line) => line.text).join("\n");
    expect(text).toContain("Ä Ö Ü ä ö ü ß");
    expect(text).toContain("Drucker: Vretti V330M");
    expect(test.lines.some((line) => line.text.length === 48 && /^1234567890/.test(line.text))).toBe(true);
  });
});
