"use client";

import type { ReactNode } from "react";
import { InvoiceDocument, type InvoiceView } from "./InvoiceDocument";

const printStyle = `
  @page { size: A4; margin: 14mm; }
  @media print {
    html.pb-intro body > * { visibility: visible !important; }
    .no-print, header, footer, #pb-boot, [data-intro] { display: none !important; }
    body, main { background: white !important; margin: 0 !important; padding: 0 !important; }
    .invoice-sheet { box-shadow: none; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
  }
`;

/** Existing A4 invoice page for Admin → Rechnungen (browser Drucken / PDF). Not used for automatic thermal POS printing. */
export function InvoicePrintSheet({
  invoice,
  error = "",
  children,
}: {
  invoice: InvoiceView | null;
  error?: string;
  children?: ReactNode;
}) {
  return (
    <main className="min-h-screen bg-white p-6 text-forest">
      <style>{printStyle}</style>
      {children}
      {error ? <p>{error}</p> : null}
      {invoice ? <InvoiceDocument invoice={invoice} /> : null}
    </main>
  );
}
