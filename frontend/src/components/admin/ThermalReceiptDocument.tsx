import { buildThermalReceipt, type ReceiptItem } from "@/server/services/printing/receipt-lines";
import type { InvoiceView } from "./InvoiceDocument";

/**
 * Compact 80mm/58mm POS receipt for printers driven through Windows (PDF). Renders the exact ESC/POS
 * lines so both print paths look the same. Separate from the A4 InvoiceDocument.
 */
export function ThermalReceiptDocument({
  invoice,
  items,
  widthMm = 80,
}: {
  invoice: InvoiceView;
  items?: ReceiptItem[];
  widthMm?: 80 | 58;
}) {
  const receipt = buildThermalReceipt(invoice, widthMm === 58 ? "ROLL_58" : "ROLL_80", items);
  return (
    <article className="thermal-receipt text-black" data-width={widthMm} style={{ ["--cols" as string]: receipt.widthChars }}>
      {receipt.lines.map((line, index) => (
        <div
          key={index}
          className={["line", line.compact ? "compact" : "", line.double ? "double" : line.tall ? "tall" : "", !line.parts?.length && line.bold ? "bold" : "", !line.parts?.length && line.heavy ? "heavy" : ""].filter(Boolean).join(" ")}
          style={{ textAlign: line.align ?? "left" }}
        >
          {line.parts?.length
            ? line.parts.map((part, partIndex) =>
                part.bold || part.heavy ? (
                  <strong key={partIndex} className={part.heavy ? "heavy" : undefined}>{part.text}</strong>
                ) : (
                  <span key={partIndex}>{part.text}</span>
                ),
              )
            : line.text || "\u00a0"}
        </div>
      ))}
    </article>
  );
}
