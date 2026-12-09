import type { InvoiceView } from "@/components/admin/InvoiceDocument";

/** One printable line for an ESC/POS thermal printer. Text is already wrapped to the column width. */
export type ReceiptLine = {
  text: string;
  align?: "left" | "center" | "right";
  bold?: boolean;
  double?: boolean;
  /** Double height, normal width: easier to read without halving the columns. */
  tall?: boolean;
};

export type ReceiptPayload = {
  widthChars: number;
  lines: ReceiptLine[];
  cut: boolean;
};

export type ThermalPaper = "ROLL_80" | "ROLL_58";

const methodLabel: Record<string, string> = { CASH: "Bar", PAYPAL: "PayPal", CARD: "Karte", SOFORT: "Sofort" };
const paymentLabel: Record<string, string> = {
  PAID: "Bezahlt",
  UNPAID: "Unbezahlt",
  PENDING: "Ausstehend",
  FAILED: "Fehlgeschlagen",
  NOT_CONFIGURED: "Nicht konfiguriert",
};

/** Font A on 80 mm paper prints 48 columns, on 58 mm 32 columns. */
export function receiptColumns(paper: ThermalPaper) {
  return paper === "ROLL_58" ? 32 : 48;
}

/**
 * Reduce text to characters the printer code page (PC850) can show.
 * German umlauts and ß stay; typographic symbols become ASCII.
 */
export function toPrinterText(value: string) {
  return value
    .normalize("NFC")
    .replace(/€/g, "EUR")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/×/g, "x")
    .replace(/[·•]/g, "-")
    .replace(/[„“”«»]/g, '"')
    .replace(/[‚‘’]/g, "'")
    .replace(/…/g, "...")
    .replace(/[\u00a0\u202f\t]/g, " ")
    .replace(/[\r\n]+/g, " ")
    .replace(/[^\x20-\x7E\u00A0-\u00FF]/gu, "?");
}

export function wrapText(text: string, width: number): string[] {
  const words: string[] = [];
  // "+" stays glued to its add-on so a line never ends with a lone "+".
  for (const word of toPrinterText(text).split(" ").filter(Boolean)) {
    if (words.at(-1) === "+") words[words.length - 1] = `+ ${word}`;
    else words.push(word);
  }
  const lines: string[] = [];
  let current = "";
  for (let word of words) {
    while (word.length > width) {
      if (current) {
        lines.push(current);
        current = "";
      }
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (!word) continue;
    if (!current) current = word;
    else if (current.length + 1 + word.length <= width) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

/** Left text wrapped in its column, right text aligned to the edge on the first line. */
export function columns(left: string, right: string, width: number, indent = ""): string[] {
  const rightText = toPrinterText(right);
  const leftWidth = Math.max(8, width - rightText.length - 1);
  const wrapped = wrapText(left, leftWidth - indent.length).map((line, index) => (index === 0 ? line : `${indent}${line}`));
  const first = wrapped[0] ?? "";
  const lines = [`${first}${" ".repeat(Math.max(1, width - first.length - rightText.length))}${rightText}`];
  for (const line of wrapped.slice(1)) lines.push(line);
  return lines;
}

export function money(cents: number) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.round(cents));
  const euros = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}${euros},${String(abs % 100).padStart(2, "0")}`;
}

function berlinDateTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function rule(width: number): ReceiptLine {
  return { text: "-".repeat(width) };
}

function plain(text: string, width: number, options: Omit<ReceiptLine, "text"> = {}): ReceiptLine[] {
  const effective = options.double ? Math.floor(width / 2) : width;
  return wrapText(text, effective).map((line) => ({ ...options, text: line }));
}

/**
 * "2x Hamburger" on the price row, then "+ Käse, + Bacon" starting on the next line and wrapping only
 * when that line is full, so five extras cost one or two lines of roll instead of five.
 */
export function itemLineParts(quantity: number, description: string) {
  const [name = "", ...details] = description
    .split("\n")
    .map((part) => part.trim())
    .filter(Boolean);
  const extras = details.map((detail) => (/% Rabatt/.test(detail) ? `(${detail})` : `+ ${detail}`));
  return { title: `${quantity}x ${name}`, extras: extras.join(", ") };
}

const ITEM_INDENT = "   ";

function itemLines(quantity: number, description: string, priceCents: number, width: number): ReceiptLine[] {
  const { title, extras } = itemLineParts(quantity, description);
  const rows = columns(title, money(priceCents), width, ITEM_INDENT);
  if (extras) rows.push(...wrapText(extras, width - ITEM_INDENT.length).map((line) => `${ITEM_INDENT}${line}`));
  return rows.map((text) => ({ text, tall: true }));
}

/** Thermal POS receipt built only from the stored invoice snapshot. */
export function buildThermalReceipt(invoice: InvoiceView, paper: ThermalPaper): ReceiptPayload {
  const width = receiptColumns(paper);
  const business = invoice.businessJson ?? {};
  const customer = invoice.customerJson ?? {};
  const totals = invoice.totalsJson;
  const delivery = customer.fulfillment === "DELIVERY";
  const lines: ReceiptLine[] = [];

  lines.push(...plain(business.tradeName || business.legalName || "Pizza Blitz", width, { align: "center", bold: true, double: true }));
  if (business.street) lines.push(...plain(business.street, width, { align: "center" }));
  const place = [business.postalCode, business.city].filter(Boolean).join(" ");
  if (place) lines.push(...plain(place, width, { align: "center" }));
  if (business.phone) lines.push(...plain(`Tel. ${business.phone}`, width, { align: "center" }));
  if (business.email) lines.push(...plain(business.email, width, { align: "center" }));
  lines.push(rule(width));

  lines.push(...plain(berlinDateTime(invoice.issuedAt), width));
  lines.push(...plain(`Rechnung ${invoice.number}`, width));
  lines.push(...plain(delivery ? "LIEFERUNG" : "ABHOLUNG", width, { bold: true, double: true }));
  lines.push(rule(width));

  lines.push(...plain(invoice.customerName || "Gast", width, { tall: true }));
  if (customer.phone) lines.push(...plain(`Tel. ${customer.phone}`, width, { tall: true }));
  if (delivery) {
    if (customer.street) lines.push(...plain(customer.street, width, { tall: true }));
    const customerPlace = [customer.postalCode, customer.city].filter(Boolean).join(" ");
    if (customerPlace) lines.push(...plain(customerPlace, width, { tall: true }));
  }
  lines.push(rule(width));

  for (const item of invoice.items) lines.push(...itemLines(item.quantity, item.description, item.lineTotalCents, width));
  lines.push(rule(width));

  const totalRow = (label: string, cents: number) => columns(label, money(cents), width).map((text) => ({ text }));
  if (totals.productDiscountCents) lines.push(...totalRow("Produktrabatt", -totals.productDiscountCents));
  lines.push(...totalRow("Zwischensumme", totals.subtotalCents));
  if (totals.discountCents) lines.push(...totalRow(`Rabatt${totals.couponCode ? ` (${totals.couponCode})` : ""}`, -totals.discountCents));
  if (totals.deliveryFeeCents) lines.push(...totalRow("Liefergebühr", totals.deliveryFeeCents));
  const grand = columns("GESAMT EUR", money(totals.totalCents), Math.floor(width / 2));
  for (const text of grand) lines.push({ text, bold: true, double: true });
  lines.push(rule(width));

  lines.push(...plain(`Zahlung: ${methodLabel[invoice.paymentMethod] ?? invoice.paymentMethod}`, width));
  lines.push(...plain(`Status: ${paymentLabel[invoice.paymentStatus] ?? invoice.paymentStatus}`, width, { bold: true }));

  const notes = customer.notes?.trim();
  if (notes) {
    lines.push(rule(width));
    lines.push({ text: "Hinweis:", bold: true });
    for (const part of notes.split(/\r?\n/)) lines.push(...plain(part, width));
  }

  lines.push(rule(width));
  lines.push(...plain("Vielen Dank für Ihre Bestellung!", width, { align: "center" }));
  return { widthChars: width, lines: thick(lines), cut: true };
}

/** Thermal print in normal weight is thin and pale; every line goes out emphasized. */
function thick(lines: ReceiptLine[]): ReceiptLine[] {
  return lines.map((line) => ({ ...line, bold: true }));
}

/** Test slip: shows the column width and German characters without any order data. */
export function buildThermalTestReceipt(paper: ThermalPaper, printerName: string | null, shopName = "Pizza Blitz"): ReceiptPayload {
  const width = receiptColumns(paper);
  const ruler = "1234567890".repeat(Math.ceil(width / 10)).slice(0, width);
  return {
    widthChars: width,
    cut: true,
    lines: thick([
      ...plain(shopName, width, { align: "center", double: true }),
      ...plain("Testdruck (Bon)", width, { align: "center" }),
      rule(width),
      ...plain(`Papier: ${paper === "ROLL_58" ? "58" : "80"} mm, ${width} Zeichen`, width),
      ...(printerName ? plain(`Drucker: ${printerName}`, width) : []),
      ...plain(`Zeit: ${berlinDateTime(new Date().toISOString())}`, width),
      { text: ruler },
      ...plain("Umlaute: Ä Ö Ü ä ö ü ß", width),
      ...itemLines(2, "Pizza Spezial\nKäse\nBrötchen", 2550, width),
      rule(width),
      ...plain("Drucker verbunden.", width, { align: "center" }),
    ]),
  };
}
