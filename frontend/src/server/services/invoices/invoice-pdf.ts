import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { formatEuro, formatGermanDate } from "@/lib/format";
import { publicShopName } from "@/lib/shop-name";
import { orderCode } from "@pizzablitz/shared";

type InvoicePdf = {
  number: string;
  kind: "INVOICE" | "CREDIT_NOTE";
  status: "ISSUED" | "CANCELLED";
  orderPublicNumber: number;
  issuedAt: Date | string;
  customerName: string;
  customerEmail: string;
  paymentMethod: string;
  paymentStatus: string;
  taxNote: string;
  businessJson: unknown;
  customerJson: unknown;
  totalsJson: unknown;
  paymentJson: unknown;
  items: Array<{ position: number; description: string; quantity: number; unitPriceCents: number; lineTotalCents: number }>;
};

const methodLabel: Record<string, string> = {
  CASH: "Bar",
  PAYPAL: "PayPal",
  CARD: "Karte",
  SOFORT: "Sofort",
};
const paymentLabel: Record<string, string> = {
  PAID: "Bezahlt",
  UNPAID: "Unbezahlt",
  PENDING: "Ausstehend",
  FAILED: "Fehlgeschlagen",
  NOT_CONFIGURED: "Nicht konfiguriert",
};

function record(value: unknown) {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function cents(value: unknown) {
  return typeof value === "number" ? value : 0;
}

function wrap(value: string, font: PDFFont, size: number, width: number) {
  const lines: string[] = [];
  for (const raw of value.split("\n")) {
    const words = raw.split(/\s+/).filter(Boolean);
    let current = "";
    for (const word of words.length ? words : [""]) {
      const next = current ? `${current} ${word}` : word;
      if (current && font.widthOfTextAtSize(next, size) > width) {
        lines.push(current);
        current = word;
      } else current = next;
    }
    lines.push(current);
  }
  return lines.length ? lines : [""];
}

export async function renderInvoicePdf(invoice: InvoicePdf) {
  const doc = await PDFDocument.create();
  doc.setTitle(invoice.number);
  doc.setSubject(invoice.kind === "CREDIT_NOTE" ? "Gutschrift" : "Rechnung");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const business = record(invoice.businessJson);
  const customer = record(invoice.customerJson);
  const totals = record(invoice.totalsJson);
  const payment = record(invoice.paymentJson);
  const title = invoice.kind === "CREDIT_NOTE" ? "Gutschrift" : "Rechnung";
  const margin = 48;
  let page = doc.addPage([595.28, 841.89]);
  let y = 800;

  const draw = (value: string, x: number, size: number, face = font, color = rgb(0.1, 0.14, 0.12)) => {
    page.drawText(value, { x, y, size, font: face, color });
  };
  const ensure = (needed: number) => {
    if (y - needed >= 48) return;
    page = doc.addPage([595.28, 841.89]);
    y = 800;
    draw(`Rechnung ${invoice.number}`, margin, 9, font, rgb(0.35, 0.4, 0.38));
    y -= 22;
  };

  draw(publicShopName(text(business.tradeName)) || publicShopName(text(business.legalName)) || "Restaurant", margin, 16, bold);
  y -= 16;
  for (const line of [publicShopName(text(business.legalName)), [text(business.street), `${text(business.postalCode)} ${text(business.city)}`.trim()].filter(Boolean).join(", "), text(business.phone), text(business.email), text(business.vatId) ? `USt-IdNr. ${text(business.vatId)}` : "", text(business.taxNumber) ? `Steuernummer ${text(business.taxNumber)}` : ""].filter(Boolean)) {
    draw(line, margin, 9);
    y -= 12;
  }

  y -= 16;
  draw(title, margin, 18, bold);
  y -= 16;
  if (invoice.status === "CANCELLED") {
    draw("Storniert", margin, 10, bold, rgb(0.55, 0.15, 0.12));
    y -= 14;
  }
  const meta = [
    `Rechnungsnr. ${invoice.number}`,
    `Rechnungsdatum ${formatGermanDate(invoice.issuedAt)}`,
    `Bestellung ${orderCode(invoice.orderPublicNumber)}`,
    `Zahlungsart ${methodLabel[invoice.paymentMethod] ?? invoice.paymentMethod}`,
    `Zahlungsstatus ${paymentLabel[text(payment.status) || invoice.paymentStatus] ?? invoice.paymentStatus}`,
    `Erfüllung ${text(customer.fulfillment) === "DELIVERY" ? "Lieferung" : "Abholung"}`,
  ];
  for (const line of meta) {
    draw(line, margin, 10);
    y -= 13;
  }

  y -= 10;
  draw("Kunde", margin, 11, bold);
  y -= 14;
  const address = [invoice.customerName, text(customer.street), `${text(customer.postalCode)} ${text(customer.city)}`.trim(), invoice.customerEmail, text(customer.phone)].filter(Boolean);
  for (const line of address) {
    draw(line, margin, 10);
    y -= 13;
  }

  y -= 16;
  const columns = [margin, 90, 330, 400, 480];
  const header = (target: PDFPage, top: number) => {
    target.drawText("Pos.", { x: columns[0], y: top, size: 9, font: bold });
    target.drawText("Artikel", { x: columns[1], y: top, size: 9, font: bold });
    target.drawText("Menge", { x: columns[2], y: top, size: 9, font: bold });
    target.drawText("Einzelpreis", { x: columns[3], y: top, size: 9, font: bold });
    target.drawText("Gesamt", { x: columns[4], y: top, size: 9, font: bold });
  };
  header(page, y);
  y -= 8;
  page.drawLine({ start: { x: margin, y }, end: { x: 547, y }, thickness: 0.6, color: rgb(0.75, 0.78, 0.76) });
  y -= 16;

  for (const item of invoice.items) {
    const lines = wrap(item.description, font, 9, 220);
    ensure(lines.length * 12 + 8);
    draw(String(item.position), columns[0], 9);
    draw(String(item.quantity), columns[2], 9);
    draw(formatEuro(item.unitPriceCents), columns[3], 9);
    draw(formatEuro(item.lineTotalCents), columns[4], 9);
    for (const line of lines) {
      page.drawText(line, { x: columns[1], y, size: 9, font });
      y -= 12;
    }
    y -= 4;
  }

  y -= 8;
  ensure(110);
  const rows: Array<[string, number]> = [
    ["Zwischensumme", cents(totals.subtotalCents)],
    ["Rabatt", cents(totals.discountCents)],
    ["Lieferkosten", cents(totals.deliveryFeeCents)],
    ["Gesamt", cents(totals.totalCents)],
    ["Bezahlt", cents(totals.amountPaidCents)],
    ["Offen", cents(totals.balanceCents)],
  ];
  for (const [label, amount] of rows) {
    const face = label === "Gesamt" ? bold : font;
    page.drawText(label, { x: 360, y, size: 10, font: face });
    page.drawText(formatEuro(amount), { x: 470, y, size: 10, font: face });
    y -= 14;
  }
  y -= 8;
  for (const line of wrap(invoice.taxNote, font, 8, 500)) {
    ensure(12);
    draw(line, margin, 8, font, rgb(0.3, 0.34, 0.32));
    y -= 11;
  }
  const terms = text(business.paymentTerms);
  if (terms) {
    y -= 6;
    for (const line of wrap(terms, font, 8, 500)) {
      ensure(12);
      draw(line, margin, 8);
      y -= 11;
    }
  }
  const footer = text(business.footerText);
  if (footer) {
    y -= 6;
    for (const line of wrap(footer, font, 8, 500)) {
      ensure(12);
      draw(line, margin, 8);
      y -= 11;
    }
  }

  const pages = doc.getPages();
  pages.forEach((entry, index) => {
    entry.drawText(`Seite ${index + 1} von ${pages.length}`, { x: 470, y: 28, size: 8, font, color: rgb(0.4, 0.44, 0.42) });
  });
  return Buffer.from(await doc.save());
}
