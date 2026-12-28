import { describe, expect, it } from "vitest";
import type { InvoiceView } from "@/components/admin/InvoiceDocument";
import {
  buildThermalReceipt,
  buildThermalTestReceipt,
  columns,
  money,
  receiptItemFromOrderItem,
  toPrinterText,
  wrapText,
} from "../receipt-lines";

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

  it("lays out order data, notes and address in labelled sections like the shop's order slip", () => {
    const text = buildThermalReceipt(invoice, "ROLL_80").lines.map((line) => line.text).join("\n");
    expect(text).toContain("Pizza Blitz");
    expect(text).toContain("Kuhngasse 1");
    expect(text).toContain("Tel. 07253 26560");
    expect(text).toContain("LIEFERUNG");
    expect(text).toMatch(/^Auftragsdaten$/m);
    expect(text).not.toMatch(/Rechnung/);
    expect(text).toMatch(/Zeit: 08\.12\.2026\s+E-Mail/);
    expect(text).toMatch(/19:05\s+joerg@example\.com/);
    expect(text).toMatch(/Zahlart: Bar\s+Fon: 0176 1234567/);
    const zahlart = buildThermalReceipt(invoice, "ROLL_80").lines.find((line) => line.text.includes("Zahlart:"));
    expect(zahlart?.parts?.find((part) => part.text === "Bar")?.bold).toBe(true);
    expect(zahlart?.parts?.find((part) => part.text === "Bar")?.heavy).toBeUndefined();
    expect(zahlart?.parts?.find((part) => part.text.startsWith("Zahlart:"))?.bold).toBeUndefined();
    expect(buildThermalReceipt(invoice, "ROLL_80").lines.find((line) => line.text === "Auftragsdaten")?.heavy).toBeUndefined();
    expect(text.match(/Auftragsdaten/g)).toHaveLength(1);
    expect(text.match(/An \/ Lieferung/g)).toHaveLength(1);
    expect(text).toMatch(/^Anweisungen\n {2}Bitte klingeln - 2\. Stock, Tür links$/m);
    expect(text).toMatch(/^An \/ Lieferung\nJörg Maßmann\nHauptstraße 2\n76684 Östringen\nTel\.: 0176 1234567$/m);
    const address = buildThermalReceipt(invoice, "ROLL_80").lines.filter((line) => line.compact);
    expect(address.every((line) => !line.heavy && !line.tall)).toBe(true);
    expect(text).toContain("34,00€");
  });

  it("prints a Produkt / Nr / Mg / Preis / Summe table and right-aligned totals", () => {
    const receipt = buildThermalReceipt(invoice, "ROLL_80");
    const lines = receipt.lines.map((line) => line.text);
    const header = lines.find((line) => line.startsWith("Produkt"));
    expect(header).toMatch(/^Produkt\s+Nr\s+Mg\s+Preis\s+Summe$/);
    expect(header).toHaveLength(48);
    expect(receipt.lines.find((line) => line.text === header)?.bold).toBe(true);
    expect(receipt.lines.find((line) => line.text === header)?.heavy).toBeUndefined();
    expect(lines.filter((line) => line.startsWith("Produkt")).length).toBe(1);
    const spaetzle = lines.findIndex((line) => line.startsWith("Spätzle-Pfanne"));
    expect(lines[spaetzle]).toMatch(/^Spätzle-Pfanne\s+1\s+6,00€\s+6,00€$/);
    expect(lines[spaetzle]).toHaveLength(48);
    expect(lines[spaetzle]).not.toMatch(/1 x/);
    expect(lines.find((line) => line.includes("Zwischensumme:"))).toMatch(/^\s+Zwischensumme:\s+34,00€$/);
    expect(lines.find((line) => line.includes("Gutschein"))).toMatch(/^\s+Gutschein \(BLITZ10\):\s+-2,20€$/);
    expect(lines.find((line) => line.includes("Liefergebühr:"))).toMatch(/2,50€$/);
    expect(lines.find((line) => line.includes("Summe:") && !line.includes("Zwischen"))).toMatch(/Summe:\s+34,30€$/);
  });

  it("prints the size and each extra on its own line under the product, with the extra's price", () => {
    const items = [
      receiptItemFromOrderItem(
        {
          productName: "Angebot 3",
          variantLabel: "Preis",
          variantDetail: "",
          customizationJson: { choices: [{ label: "181-Grüner Salat" }, { label: "201-Gyrosteller mit gegrilltem Putenfleisch" }], extras: [] },
        },
        { sku: "222", quantity: 2, unitPriceCents: 2_850, lineTotalCents: 5_700 },
      ),
      receiptItemFromOrderItem(
        {
          productName: "Pizza Salami",
          variantLabel: "Klein",
          variantDetail: "ca.28cm",
          customizationJson: {
            extras: [
              { name: "Hackfleisch", priceCents: 100 },
              { name: "Milde Peperoni mit", priceCents: 80 },
              { name: "Käserandfüllung", priceCents: 200 },
            ],
          },
        },
        { sku: "102", quantity: 1, unitPriceCents: 900, lineTotalCents: 1_280 },
      ),
    ];
    const lines = buildThermalReceipt(invoice, "ROLL_80", items).lines.map((line) => line.text);
    const text = lines.join("\n");
    expect(text).not.toMatch(/\+ Preis/);

    const offer = lines.findIndex((line) => line.startsWith("Angebot 3"));
    expect(lines[offer]).toMatch(/^Angebot 3\s+222\s+2\s+28,50€\s+57,00€$/);
    expect(lines[offer + 1]).toMatch(/^ {3}\+ 181-Grüner Salat$/);
    expect(text).toContain("201-Gyrosteller");
    expect(text).toContain("Putenfleisch");

    const salami = lines.findIndex((line) => line.startsWith("Pizza Salami"));
    expect(lines[salami]).toMatch(/^Pizza Salami\s+102\s+1\s+9,00€\s+12,80€$/);
    expect(lines[salami + 1]).toBe("Klein ( ca.28cm )");
    expect(lines[salami + 2]).toMatch(/^ {3}\+ Hackfleisch 1,00€$/);
    expect(text).toContain("+ Milde Peperoni mit");
    expect(text).toContain("0,80€");
    expect(text).toContain("   + Käserandfüllung 2,00€");
  });

  it("drops 'Preis' from invoice text when the order items are not available", () => {
    const fromText = buildThermalReceipt(
      { ...invoice, items: [{ id: "x", position: 1, sku: "222", description: "Angebot 3\nPreis\nTagliatelle", quantity: 1, unitPriceCents: 2_850, lineTotalCents: 2_850 }] },
      "ROLL_80",
    );
    const text = fromText.lines.map((line) => line.text).join("\n");
    expect(text).toContain("   + Tagliatelle");
    expect(text).not.toContain("Preis,");
    expect(text).not.toMatch(/\+ Preis/);
  });

  it("prints every line thick at normal height, with a double-size shop name", () => {
    const receipt = buildThermalReceipt(invoice, "ROLL_80");
    expect(receipt.lines.every((line) => line.bold)).toBe(true);
    expect(receipt.lines.every((line) => !line.tall)).toBe(true);
    expect(receipt.lines.find((line) => line.text === "Jörg Maßmann")?.compact).toBe(true);
    expect(receipt.lines.find((line) => line.text === "Pizza Blitz")?.double).toBe(true);
  });

  it("does not print Toni's Pizzablitz", () => {
    const text = buildThermalReceipt(
      {
        ...invoice,
        businessJson: { ...invoice.businessJson, tradeName: "Toni's Pizzablitz Östringen", legalName: "Toni's Pizzablitz" },
      },
      "ROLL_80",
    )
      .lines.map((line) => line.text)
      .join("\n");
    expect(text).not.toMatch(/toni/i);
    expect(text).toContain("Pizzablitz Östringen");
  });

  it("does not print the order number", () => {
    const text = buildThermalReceipt(invoice, "ROLL_80").lines.map((line) => line.text).join("\n");
    expect(text).not.toMatch(/^Bestellung /m);
    expect(text).not.toMatch(/PB-?0*42\b/);
    expect(text).not.toContain("RE-2026-0042");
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
    expect(text).toMatch(/^Kunde\nJörg Maßmann\nTel\.: 0176 1234567$/m);
    expect(text).not.toContain("Hauptstraße 2");
    expect(text).not.toContain("Liefergebühr");
  });

  it("formats money and text for the printer code page", () => {
    expect(money(123456)).toBe("1.234,56€");
    expect(money(-220)).toBe("-2,20€");
    expect(toPrinterText("5 € – „gut“ × 2 …")).toBe('5 € - "gut" x 2 ...');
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
