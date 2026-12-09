import type { InvoiceView } from "./InvoiceDocument";
import { ThermalReceiptDocument } from "./ThermalReceiptDocument";

/** Thermal POS receipt page for the Windows agent. Not used for A4 invoices. */
export function ThermalReceiptPrintSheet({
  invoice,
  widthMm = 80,
}: {
  invoice: InvoiceView;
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
      font-size: ${widthMm === 58 ? "10px" : "11px"};
      line-height: 1.25;
      color: #000;
    }
    .thermal-receipt .shop-name {
      font-size: ${widthMm === 58 ? "13px" : "15px"};
      font-weight: 700;
      margin: 0 0 4px;
    }
    .thermal-receipt p { margin: 0 0 2px; }
    .thermal-receipt .rule {
      border: 0;
      border-top: 1px dashed #000;
      margin: 6px 0;
    }
    .thermal-receipt .item { margin-bottom: 4px; }
    .thermal-receipt .item-row {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 4px;
      align-items: start;
    }
    .thermal-receipt .name { word-break: break-word; padding-left: 1.6em; text-indent: -1.6em; }
    .thermal-receipt .extras { margin: 0; padding-left: 1.6em; word-break: break-word; }
    .thermal-receipt .totals .total-row,
    .thermal-receipt .total-row {
      display: flex;
      justify-content: space-between;
      gap: 8px;
    }
    .thermal-receipt .grand {
      font-weight: 700;
      margin-top: 4px;
      font-size: 1.05em;
    }
    .thermal-receipt .notes { white-space: pre-wrap; word-break: break-word; }
    .thermal-receipt .text-center { text-align: center; }
    @media print {
      .no-print, header, footer, #pb-boot, [data-intro] { display: none !important; }
    }
  `;

  return (
    <main className="thermal-wrap">
      <style>{style}</style>
      <ThermalReceiptDocument invoice={invoice} widthMm={widthMm} />
    </main>
  );
}
