import type { InvoiceView } from "@/components/admin/InvoiceDocument";
import { publicShopName } from "@/lib/shop-name";

/** One printable line for an ESC/POS thermal printer. Text is already wrapped to the column width. */
export type ReceiptLine = {
  text: string;
  align?: "left" | "center" | "right";
  bold?: boolean;
  double?: boolean;
  /** Taller than normal, normal width: easier to read without halving the columns. */
  tall?: boolean;
  /** Printed twice on the same spot so the strokes are heavier than normal bold. */
  heavy?: boolean;
  /** Normal height and tight leading. Used for the delivery address so it stays short and dark. */
  compact?: boolean;
  /** When set, the printer bolds only these pieces. `text` is their joined value. */
  parts?: Array<{ text: string; bold?: boolean; heavy?: boolean }>;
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
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/×/g, "x")
    .replace(/[·•]/g, "-")
    .replace(/[„“”«»]/g, '"')
    .replace(/[‚‘’]/g, "'")
    .replace(/…/g, "...")
    .replace(/[\u00a0\u202f\t]/g, " ")
    .replace(/[\r\n]+/g, " ")
    .replace(/[^\x20-\x7E\u00A0-\u00FF\u20AC]/gu, "?");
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
  return `${sign}${euros},${String(abs % 100).padStart(2, "0")}€`;
}

function berlinDateTime(iso: string) {
  const parts = berlinParts(iso);
  return [parts.date, parts.time].filter(Boolean).join(", ");
}

function berlinParts(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { date: "", time: "" };
  const timeZone = "Europe/Berlin";
  return {
    date: new Intl.DateTimeFormat("de-DE", { timeZone, day: "2-digit", month: "2-digit", year: "numeric" }).format(date),
    time: new Intl.DateTimeFormat("de-DE", { timeZone, hour: "2-digit", minute: "2-digit" }).format(date),
  };
}

/**
 * Auftragsdaten in two columns, so it does not spend a line on every field.
 * Zeit and the clock sit on the left, E-Mail and the address on the right, then Zahlart beside Fon.
 */
function orderDataLines(invoice: InvoiceView, width: number): ReceiptLine[] {
  const customer = invoice.customerJson ?? {};
  const when = berlinParts(invoice.issuedAt);
  const email = (customer.email || invoice.customerEmail || "").trim();
  const phone = customer.phone?.trim() ?? "";
  const method = toPrinterText(methodLabel[invoice.paymentMethod] ?? invoice.paymentMethod);
  const gap = width >= 40 ? 2 : 1;
  const leftWidth = width >= 40 ? 18 : 16;
  const rightWidth = width - gap - leftWidth;
  const emailLines = email ? wrapText(email, rightWidth) : [];
  const fonLines = phone ? wrapText(`Fon: ${phone}`, rightWidth) : [];

  const side = (left: string, right: string): ReceiptLine => ({
    text: `${toPrinterText(left).padEnd(leftWidth)}${" ".repeat(gap)}${toPrinterText(right)}`.trimEnd(),
  });

  const label = "Zahlart: ";
  const fon = fonLines[0] ?? "";
  const pad = Math.max(gap, leftWidth - (label.length + method.length) + gap);
  const zahlart: ReceiptLine = {
    text: `${label}${method}${" ".repeat(pad)}${fon}`.trimEnd(),
    parts: [
      { text: label },
      { text: method, bold: true, heavy: true },
      { text: `${" ".repeat(pad)}${fon}` },
    ],
  };

  return [
    { text: "" },
    { text: "Auftragsdaten", bold: true, heavy: true },
    side(`Zeit: ${when.date}`, "E-Mail"),
    side(when.time, emailLines[0] ?? ""),
    ...emailLines.slice(1).map((line) => side("", line)),
    zahlart,
    ...fonLines.slice(1).map((line) => side("", line)),
  ];
}

function rule(width: number): ReceiptLine {
  return { text: "-".repeat(width) };
}

function plain(text: string, width: number, options: Omit<ReceiptLine, "text"> = {}): ReceiptLine[] {
  const effective = options.double ? Math.floor(width / 2) : width;
  return wrapText(text, effective).map((line) => ({ ...options, text: line }));
}

/** One extra under a product. priceCents 0 prints without a price (included extras are free). */
export type ReceiptAddOn = { name: string; priceCents: number };

/** One bon row: product, its real size (never the placeholder "Preis"), add-ons, and the snapshot prices. */
export type ReceiptItem = {
  sku: string;
  name: string;
  size: string;
  addOns: ReceiptAddOn[];
  note: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
};

/** Choices and extras as stored on the order item, each with its own price. */
function addOnsFromCustomization(value: unknown): ReceiptAddOn[] {
  if (!value || typeof value !== "object") return [];
  const record = value as { choices?: unknown; extras?: unknown };
  const addOns: ReceiptAddOn[] = [];
  for (const list of [record.choices, record.extras]) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (!entry || typeof entry !== "object") continue;
      const extra = entry as { label?: unknown; name?: unknown; priceCents?: unknown; quantity?: unknown; included?: unknown };
      const name = (typeof extra.label === "string" ? extra.label : typeof extra.name === "string" ? extra.name : "").trim();
      if (!name) continue;
      const quantity = typeof extra.quantity === "number" && extra.quantity > 1 ? extra.quantity : 1;
      const price = extra.included === true || typeof extra.priceCents !== "number" ? 0 : extra.priceCents;
      addOns.push({ name: quantity > 1 ? `${name} x ${quantity}` : name, priceCents: price });
    }
  }
  return addOns;
}

/** Single-price products carry the variant label "Preis"; it is not a size and must not print. */
const PLACEHOLDER_VARIANT = /^preis$/i;

function discountNote(percent: number | null | undefined, originalUnitPriceCents: number | null | undefined) {
  return percent && percent > 0 && originalUnitPriceCents ? `${percent} % Rabatt, statt ${money(originalUnitPriceCents)}` : "";
}

function itemNote(value: unknown) {
  if (!value || typeof value !== "object" || !("note" in value)) return "";
  const note = (value as { note?: unknown }).note;
  return typeof note === "string" ? note.trim() : "";
}

/** Structured row from the ordered item. Prices and quantity come from the invoice snapshot. */
export function receiptItemFromOrderItem(
  orderItem: {
    productName: string;
    variantLabel: string;
    variantDetail: string;
    customizationJson: unknown;
    discountPercent?: number | null;
    originalUnitPriceCents?: number | null;
  },
  invoiceItem: { sku?: string; quantity: number; unitPriceCents: number; lineTotalCents: number },
): ReceiptItem {
  const size = [orderItem.variantLabel, orderItem.variantDetail]
    .map((part) => part.trim())
    .filter((part) => part && !PLACEHOLDER_VARIANT.test(part));
  return {
    sku: invoiceItem.sku ?? "",
    name: orderItem.productName.trim(),
    size: size.length === 2 ? `${size[0]} ( ${size[1]} )` : (size[0] ?? ""),
    addOns: addOnsFromCustomization(orderItem.customizationJson),
    note: [discountNote(orderItem.discountPercent, orderItem.originalUnitPriceCents), itemNote(orderItem.customizationJson)].filter(Boolean).join(" · "),
    quantity: invoiceItem.quantity,
    unitPriceCents: invoiceItem.unitPriceCents,
    lineTotalCents: invoiceItem.lineTotalCents,
  };
}

/** Fallback when only the invoice text exists: first line is the product, later lines are details. */
export function receiptItemFromInvoiceLine(item: InvoiceView["items"][number]): ReceiptItem {
  const [name = "", ...details] = item.description
    .split("\n")
    .map((part) => part.trim())
    .filter(Boolean);
  const note = details.find((detail) => /% Rabatt/.test(detail)) ?? "";
  return {
    sku: item.sku ?? "",
    name,
    size: "",
    addOns: details
      .filter((detail) => detail !== note && !PLACEHOLDER_VARIANT.test(detail))
      .map((detail) => ({ name: detail, priceCents: 0 })),
    note,
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    lineTotalCents: item.lineTotalCents,
  };
}

const ADDON_INDENT = "   ";
/** Wrapped add-on text lines up under the word after "+ ". */
const ADDON_HANG = "     ";

/** One extra, "+ Hackfleisch 1,00€", wrapped to the given width. Continuation lines line up under the name. */
function extraLines(addOn: ReceiptAddOn, width: number): string[] {
  const price = addOn.priceCents > 0 ? ` ${money(addOn.priceCents)}` : "";
  return wrapText(`+ ${addOn.name}${price}`, width - ADDON_HANG.length).map((line) =>
    `${line.startsWith("+") ? ADDON_INDENT : ADDON_HANG}${line}`,
  );
}

const NR_WIDTH = 4;
/** "14,50€" and "1 x" share this column; the line total "12,80€" has its own. */
const PRICE_WIDTH = 7;
const SUM_WIDTH = 8;
/** "Produkt Nr Preis Summe" needs the full 80 mm row; 58 mm stacks the numbers under the product. */
const TABLE_MIN_WIDTH = 40;

function tableRight(nr: string, price: string, sum: string) {
  return `${nr.padStart(NR_WIDTH)} ${price.padStart(PRICE_WIDTH)} ${sum.padStart(SUM_WIDTH)}`;
}

function tableHeader(width: number): string[] {
  if (width < TABLE_MIN_WIDTH) return [columns("Produkt", "Summe", width)[0]!];
  const right = tableRight("Nr", "Preis", "Summe");
  return [`${"Produkt".padEnd(width - right.length - 1)} ${right}`];
}

/** Put the price columns on this line, or on the following line when the text is too long to share it. */
function shareLine(text: string, right: string, nameWidth: number): string[] {
  if (text.length <= nameWidth) return [`${text.padEnd(nameWidth)} ${right}`];
  return [text, `${"".padEnd(nameWidth)} ${right}`];
}

/**
 * Like the shop's slips. Without extras the product line carries the number, "1 x" and the line total,
 * and the next line carries the size and the unit price. With extras the name and size stand alone and
 * the columns start beside the extras, each extra on its own line with its own price.
 */
function itemRows(item: ReceiptItem, width: number): string[] {
  const sum = money(item.lineTotalCents);
  const unit = money(item.unitPriceCents);
  const sku = toPrinterText(item.sku);
  const qty = `${item.quantity} x`;
  const note = item.note ? wrapText(`(${item.note})`, width - ADDON_INDENT.length).map((line) => `${ADDON_INDENT}${line}`) : [];
  if (width < TABLE_MIN_WIDTH) {
    const meta = [sku, qty, unit, sum].filter(Boolean).join("  ");
    return [
      ...wrapText(item.name, width),
      ...(item.size ? wrapText(item.size, width) : []),
      meta.padStart(width),
      ...item.addOns.flatMap((addOn) => extraLines(addOn, width)),
      ...note,
    ];
  }
  const nameWidth = Math.max(8, width - tableRight("", "", "").length - 1);
  if (!item.addOns.length) {
    const names = wrapText(item.name, nameWidth);
    const rows = [...shareLine(names[0]!, tableRight(sku, qty, sum), nameWidth), ...names.slice(1)];
    const sizeLines = item.size ? wrapText(item.size, nameWidth) : [];
    rows.push(...(sizeLines.length ? [...shareLine(sizeLines[0]!, tableRight("", unit, ""), nameWidth), ...sizeLines.slice(1)] : shareLine("", tableRight("", unit, ""), nameWidth)));
    return [...rows, ...note];
  }
  const rows = [...wrapText(item.name, width), ...(item.size ? wrapText(item.size, width) : [])];
  let placedQuantity = false;
  let placedUnit = false;
  for (const addOn of item.addOns) {
    const [first = "", ...rest] = extraLines(addOn, placedUnit ? width : nameWidth);
    if (!placedQuantity) {
      rows.push(...shareLine(first, tableRight(sku, qty, sum), nameWidth));
      placedQuantity = true;
    } else if (!placedUnit) {
      rows.push(...shareLine(first, tableRight("", unit, ""), nameWidth));
      placedUnit = true;
    } else {
      rows.push(first);
    }
    rows.push(...rest);
  }
  if (!placedUnit) rows.push(...shareLine("", tableRight("", unit, ""), nameWidth));
  if (!placedQuantity) rows.push(...shareLine("", tableRight(sku, qty, sum), nameWidth));
  return [...rows, ...note];
}

/** "Zwischensumme:   29,00" pushed to the right edge, as on the shop's order slips. */
function totalRow(label: string, cents: number, width: number): string[] {
  const value = money(cents).padStart(SUM_WIDTH);
  const text = toPrinterText(`${label}: `);
  if (text.length + value.length <= width) return [`${text}${value}`.padStart(width)];
  return [...wrapText(label, width), value.padStart(width)];
}

/** Name, street, place and phone on successive lines, like the shop slip: no blank gaps, black strokes. */
function addressBlock(invoice: InvoiceView, width: number, delivery: boolean): ReceiptLine[] {
  const customer = invoice.customerJson ?? {};
  const place = [customer.postalCode, customer.city].filter(Boolean).join(" ");
  const phone = customer.phone?.trim();
  const rows = [
    invoice.customerName || "Gast",
    ...(delivery && customer.street?.trim() ? [customer.street.trim()] : []),
    ...(delivery && place ? [place] : []),
    ...(phone ? [`Tel.: ${phone}`] : []),
  ];
  return [
    { text: "" },
    { text: delivery ? "An / Lieferung" : "Kunde", bold: true, heavy: true, compact: true },
    ...rows.flatMap((text) => plain(text, width, { heavy: true, compact: true })),
  ];
}

function section(title: string, width: number, body: string[]): ReceiptLine[] {
  if (!body.length) return [];
  const indented = body.flatMap((text) => wrapText(text, width - 2).map((line) => ({ text: `  ${line}` })));
  return [{ text: "" }, ...plain(title, width), ...indented];
}

/** Thermal POS receipt from the stored invoice snapshot. `items` adds structure (size, add-ons) when known. */
export function buildThermalReceipt(invoice: InvoiceView, paper: ThermalPaper, items?: ReceiptItem[]): ReceiptPayload {
  const width = receiptColumns(paper);
  const business = invoice.businessJson ?? {};
  const customer = invoice.customerJson ?? {};
  const totals = invoice.totalsJson;
  const delivery = customer.fulfillment === "DELIVERY";
  const header: ReceiptLine[] = [];
  const body: ReceiptLine[] = [];

  const shop = publicShopName(business.tradeName) || publicShopName(business.legalName) || "Pizza Blitz";
  header.push(...plain(shop, width, { align: "center", bold: true, double: true }));
  if (business.street) header.push(...plain(business.street, width, { align: "center" }));
  const place = [business.postalCode, business.city].filter(Boolean).join(" ");
  if (place) header.push(...plain(place, width, { align: "center" }));
  if (business.phone) header.push(...plain(`Tel. ${business.phone}`, width, { align: "center" }));
  if (business.email) header.push(...plain(business.email, width, { align: "center" }));
  header.push(rule(width));
  header.push(...plain(delivery ? "LIEFERUNG" : "ABHOLUNG", width, { double: true }));

  body.push(...orderDataLines(invoice, width));

  const notes = customer.notes?.trim();
  body.push(...section("Anweisungen", width, notes ? notes.split(/\r?\n/).filter((part) => part.trim()) : []));

  body.push(...addressBlock(invoice, width, delivery));

  body.push(rule(width));
  body.push(...tableHeader(width).map((text) => ({ text })));
  body.push(rule(width));
  for (const item of items ?? invoice.items.map(receiptItemFromInvoiceLine)) {
    body.push(...itemRows(item, width).map((text) => ({ text })));
  }
  body.push(rule(width));

  if (totals.productDiscountCents) body.push(...totalRow("Produktrabatt", -totals.productDiscountCents, width).map((text) => ({ text })));
  body.push(...totalRow("Zwischensumme", totals.subtotalCents, width).map((text) => ({ text })));
  if (totals.discountCents) {
    const coupon = totals.couponSummary || totals.couponCode;
    body.push(...totalRow(`Gutschein${coupon ? ` (${coupon})` : ""}`, -totals.discountCents, width).map((text) => ({ text })));
  }
  if (totals.deliveryFeeCents) body.push(...totalRow("Liefergebühr", totals.deliveryFeeCents, width).map((text) => ({ text })));
  const grandWidth = Math.floor(width / 2);
  for (const text of totalRow("Summe", totals.totalCents, grandWidth)) body.push({ text, double: true });

  body.push(rule(width));
  body.push(...plain("Vielen Dank für Ihre Bestellung!", width, { align: "center" }));
  return { widthChars: width, lines: thick([...header, ...bigger(body)]), cut: true };
}

/** Body text prints at double height (same column count) so it reads like the shop's larger order slips. */
function bigger(lines: ReceiptLine[]): ReceiptLine[] {
  return lines.map((line) => (line.double || line.compact || !line.text || /^-+$/.test(line.text) ? line : { ...line, tall: true }));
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
      ...tableHeader(width).map((text) => ({ text })),
      ...itemRows(
        {
          sku: "220",
          name: "Pizza Spezial",
          size: "Gross ca.32cm",
          addOns: [
            { name: "Käse", priceCents: 100 },
            { name: "Brötchen", priceCents: 0 },
          ],
          note: "",
          quantity: 2,
          unitPriceCents: 1275,
          lineTotalCents: 2550,
        },
        width,
      ).map((text) => ({ text, tall: true })),
      rule(width),
      ...plain("Drucker verbunden.", width, { align: "center" }),
    ]),
  };
}
