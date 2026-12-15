import type { ReceiptItem } from "@/server/services/printing/receipt-lines";
import type { InvoiceView } from "./InvoiceDocument";
import { ThermalReceiptDocument } from "./ThermalReceiptDocument";

/** Thermal POS receipt page for the Windows agent. Not used for A4 invoices. */
export function ThermalReceiptPrintSheet({
  invoice,
  items,
  widthMm = 80,
}: {
  invoice: InvoiceView;
  items?: ReceiptItem[];
  widthMm?: 80 | 58;
}) {
  const pageWidth = `${widthMm}mm`;
  const style = `
    @page { size: ${pageWidth} auto; margin: 2mm; }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: white !important;
      color: #000 !important;
    }
    .thermal-wrap {
      width: ${pageWidth};
      max-width: ${pageWidth};
      margin: 0 auto;
      padding: 0;
      background: white;
    }
    .thermal-receipt {
      width: 100%;
      font-family: "Consolas", "Courier New", monospace;
      /* Column width stays the same. +2pt is pulled back with tracking so the right edge is not cut off. */
      font-size: calc(${widthMm - 6}mm / var(--cols) / 0.55 + 2pt);
      letter-spacing: calc((${widthMm - 6}mm / var(--cols)) - 0.55em);
      line-height: 1.2;
      color: #000;
    }
    .thermal-receipt .line { white-space: pre; overflow: hidden; }
    .thermal-receipt .bold { font-weight: 700; }
    .thermal-receipt .heavy { font-weight: 900; -webkit-text-stroke: 0.7px #000; paint-order: stroke fill; }
    .thermal-receipt .tall { transform: scaleY(2); transform-origin: top; margin-bottom: 1.2em; }
    .thermal-receipt .compact {
      transform: none;
      margin: 0;
      line-height: 1.05;
      font-weight: 900;
      -webkit-text-stroke: 0.6px #000;
      paint-order: stroke fill;
    }
    .thermal-receipt .double { font-size: 2em; }
    @media print {
      .no-print, header, footer, #pb-boot, [data-intro] { display: none !important; }
    }
  `;

  return (
    <main className="thermal-wrap">
      <style>{style}</style>
      <ThermalReceiptDocument invoice={invoice} items={items} widthMm={widthMm} />
    </main>
  );
}
