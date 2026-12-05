import { formatEuro } from "@/lib/format";

export const TAX_NOTE =
  "Eine Umsatzsteuer-Aufschlüsselung ist nicht hinterlegt. Die ausgewiesenen Beträge sind die gespeicherten Bestellpreise. Es wird kein Steuersatz angenommen.";

export const BILLABLE_STATUSES = ["ACCEPTED", "PREPARING", "READY_FOR_PICKUP", "OUT_FOR_DELIVERY", "COMPLETED"] as const;

export function formatInvoiceNumber(prefix: string, year: number, sequence: number) {
  const clean = prefix.replace(/[^A-Za-z0-9-]/g, "").slice(0, 12) || "RE";
  return `${clean}-${year}-${String(sequence).padStart(4, "0")}`;
}

export function creditPrefix(prefix: string) {
  const clean = prefix.replace(/[^A-Za-z0-9-]/g, "").slice(0, 8) || "RE";
  return `${clean}-GS`;
}

export function berlinYear(date = new Date()) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", year: "numeric" }).format(date));
}

export function paymentAmounts(totalCents: number, paymentStatus: string) {
  const amountPaidCents = paymentStatus === "PAID" ? totalCents : 0;
  return { amountPaidCents, balanceCents: totalCents - amountPaidCents };
}

export function customizationLines(value: unknown) {
  if (!value || typeof value !== "object") return [] as string[];
  const record = value as { choices?: unknown; extras?: unknown };
  const lines: string[] = [];
  if (Array.isArray(record.choices)) {
    for (const choice of record.choices) {
      if (!choice || typeof choice !== "object") continue;
      const label =
        "label" in choice && typeof choice.label === "string"
          ? choice.label
          : "name" in choice && typeof choice.name === "string"
            ? choice.name
            : "";
      if (label) lines.push(label);
    }
  }
  if (Array.isArray(record.extras)) {
    for (const extra of record.extras) {
      if (!extra || typeof extra !== "object") continue;
      const name = "name" in extra && typeof extra.name === "string" ? extra.name : "";
      const quantity = "quantity" in extra && typeof extra.quantity === "number" ? extra.quantity : 1;
      if (name) lines.push(quantity > 1 ? `${name} × ${quantity}` : name);
    }
  }
  return lines;
}

export function itemDescription(input: {
  productName: string;
  variantLabel: string;
  variantDetail: string;
  customizationJson: unknown;
  discountPercent?: number;
  originalUnitPriceCents?: number | null;
  unitPriceCents?: number;
}) {
  const head = [input.productName, input.variantLabel, input.variantDetail].map((part) => part.trim()).filter(Boolean);
  const extras = customizationLines(input.customizationJson);
  const discount =
    input.discountPercent && input.discountPercent > 0 && input.originalUnitPriceCents
      ? `${input.discountPercent} % Rabatt, statt ${formatEuro(input.originalUnitPriceCents)}`
      : "";
  return [...head, ...extras, discount].filter(Boolean).join("\n");
}

export function parseOrderNumberQuery(value: string) {
  const trimmed = value.trim();
  const match = trimmed.match(/^(?:PB-)?0*(\d+)$/i);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isInteger(number) && number > 0 ? number : null;
}
