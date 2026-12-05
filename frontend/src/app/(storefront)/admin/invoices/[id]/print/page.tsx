"use client";

import { InvoiceDocument, type InvoiceView } from "@/components/admin/InvoiceDocument";
import { api } from "@/lib/api";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

export default function InvoicePrintPage() {
  const params = useParams<{ id: string }>();
  const [invoice, setInvoice] = useState<InvoiceView | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    document.documentElement.classList.remove("pb-intro");
    document.documentElement.classList.add("pb-skip-intro");
    let cancelled = false;
    api<InvoiceView>(`/api/admin/invoices/${params.id}`)
      .then((next) => {
        if (cancelled) return;
        setInvoice(next);
        window.setTimeout(() => window.print(), 300);
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "Rechnung konnte nicht geladen werden.");
      });
    return () => {
      cancelled = true;
    };
  }, [params.id]);

  return (
    <main className="min-h-screen bg-white p-6 text-forest">
      <style>{`
        @page { size: A4; margin: 14mm; }
        @media print {
          html.pb-intro body > * { visibility: visible !important; }
          .no-print, header, footer, #pb-boot, [data-intro] { display: none !important; }
          body, main { background: white !important; margin: 0 !important; padding: 0 !important; }
          .invoice-sheet { box-shadow: none; }
          thead { display: table-header-group; }
          tr { break-inside: avoid; }
        }
      `}</style>
      <div className="no-print mb-4 flex gap-3">
        <button className="rounded-full bg-forest px-4 py-2 text-sm text-white" type="button" onClick={() => window.print()}>Drucken</button>
      </div>
      {error ? <p>{error}</p> : null}
      {invoice ? <InvoiceDocument invoice={invoice} /> : null}
    </main>
  );
}
