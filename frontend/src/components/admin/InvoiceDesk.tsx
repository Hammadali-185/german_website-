"use client";

import { api } from "@/lib/api";
import { formatEuro, formatGermanDate } from "@/lib/format";
import { startPolling } from "@/lib/order-sync-client";
import { orderCode } from "@pizzablitz/shared";
import { useEffect, useRef, useState } from "react";
import { InvoiceDocument, type InvoiceView } from "./InvoiceDocument";

type ListedInvoice = InvoiceView & { printStatus?: { status: string; statusLabel: string; lastError: string | null } | null };
type ListResponse = { items: ListedInvoice[]; total: number; page: number; pageSize: number };
type Settings = {
  legalName: string; tradeName: string; street: string; postalCode: string; city: string; country: string;
  phone: string; email: string; vatId: string; taxNumber: string; logoUrl: string; prefix: string;
  footerText: string; paymentTerms: string; nextNumber: number;
};

const paymentLabel: Record<string, string> = { PAID: "Bezahlt", UNPAID: "Unbezahlt", PENDING: "Ausstehend", FAILED: "Fehlgeschlagen", NOT_CONFIGURED: "Nicht konfiguriert" };
const methodLabel: Record<string, string> = { CASH: "Bar", PAYPAL: "PayPal", CARD: "Karte", SOFORT: "Sofort" };

export function InvoiceDesk() {
  const [q, setQ] = useState("");
  const [paymentStatus, setPaymentStatus] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [invoiceStatus, setInvoiceStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResponse | null>(null);
  const [selected, setSelected] = useState<InvoiceView | null>(null);
  const selectedRef = useRef<HTMLElement>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: "20", sort });
    if (q.trim()) params.set("q", q.trim());
    if (paymentStatus) params.set("paymentStatus", paymentStatus);
    if (paymentMethod) params.set("paymentMethod", paymentMethod);
    if (invoiceStatus) params.set("invoiceStatus", invoiceStatus);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    let cancelled = false;
    api<ListResponse>(`/api/admin/invoices?${params}`)
      .then((next) => { if (!cancelled) setData(next); })
      .catch((caught) => { if (!cancelled) setError(caught instanceof Error ? caught.message : "Rechnungen konnten nicht geladen werden."); });
    return () => { cancelled = true; };
  }, [q, paymentStatus, paymentMethod, invoiceStatus, from, to, sort, page, tick]);

  useEffect(() => startPolling({ intervalMs: 20000, hiddenIntervalMs: 20000, onTick: async () => setTick((value) => value + 1) }), []);

  useEffect(() => {
    if (!showSettings || settings) return;
    api<{ settings: Settings }>("/api/admin/invoices/settings")
      .then((next) => setSettings(next.settings))
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Einstellungen fehlen."));
  }, [showSettings, settings]);

  async function openInvoice(id: string) {
    const invoice = await api<InvoiceView>(`/api/admin/invoices/${id}`);
    setSelected(invoice);
  }

  useEffect(() => {
    if (!selected) return;
    selectedRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [selected]);

  async function downloadPdf(invoice: InvoiceView) {
    const response = await fetch(`/api/admin/invoices/${invoice.id}/pdf`, { credentials: "include" });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(typeof body.error === "string" ? body.error : "PDF konnte nicht erstellt werden.");
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${invoice.number}.pdf`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-4">
      {error ? <p className="rounded-2xl border border-brand/20 bg-white p-4 text-sm text-brand">{error}</p> : null}
      {notice ? <p className="rounded-2xl border border-forest/10 bg-white p-4 text-sm">{notice}</p> : null}
      <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-forest/10 bg-white p-4">
        <label className="text-sm">Auftrag
          <input className="mt-1 block rounded-xl border border-forest/15 px-3 py-2" value={reference} onChange={(event) => setReference(event.target.value)} placeholder="PB-0004" />
        </label>
        <button
          className="rounded-full bg-forest px-4 py-2 text-sm text-white"
          type="button"
          onClick={() => {
            setError("");
            api<InvoiceView>("/api/admin/invoices/issue", { method: "POST", body: JSON.stringify({ reference }) })
              .then((invoice) => { setSelected(invoice); setTick((value) => value + 1); setNotice(`Rechnung ${invoice.number} ist gespeichert.`); })
              .catch((caught) => setError(caught instanceof Error ? caught.message : "Rechnung konnte nicht erstellt werden."));
          }}
        >Rechnung erstellen</button>
        <button className="rounded-full border border-forest/15 px-4 py-2 text-sm" type="button" onClick={() => setShowSettings((value) => !value)}>Rechnungseinstellungen</button>
      </div>
      {showSettings && settings ? (
        <form
          className="grid gap-3 rounded-2xl border border-forest/10 bg-white p-4 md:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const body = Object.fromEntries([...form.entries()].map(([key, value]) => [key, String(value)]));
            api<Settings>("/api/admin/invoices/settings", { method: "PATCH", body: JSON.stringify(body) })
              .then((next) => { setSettings(next); setNotice("Rechnungseinstellungen gespeichert. Bereits ausgestellte Rechnungen bleiben unverändert."); })
              .catch((caught) => setError(caught instanceof Error ? caught.message : "Speichern fehlgeschlagen."));
          }}
        >
          {([
            ["legalName", "Firmenname"],
            ["tradeName", "Anzeigename"],
            ["street", "Straße"],
            ["postalCode", "PLZ"],
            ["city", "Ort"],
            ["country", "Land"],
            ["phone", "Telefon"],
            ["email", "E-Mail"],
            ["vatId", "USt-IdNr."],
            ["taxNumber", "Steuernummer"],
            ["logoUrl", "Logo-URL"],
            ["prefix", "Nummernpräfix"],
          ] as const).map(([field, label]) => (
            <label key={field} className="text-sm">{label}
              <input name={field} defaultValue={settings[field]} className="mt-1 w-full rounded-xl border border-forest/15 px-3 py-2" />
            </label>
          ))}
          <label className="text-sm md:col-span-2">Zahlungsbedingungen
            <textarea name="paymentTerms" defaultValue={settings.paymentTerms} className="mt-1 w-full rounded-xl border border-forest/15 px-3 py-2" />
          </label>
          <label className="text-sm md:col-span-2">Fußzeile
            <textarea name="footerText" defaultValue={settings.footerText} className="mt-1 w-full rounded-xl border border-forest/15 px-3 py-2" />
          </label>
          <p className="text-xs text-mute md:col-span-2">Nächste Nummer: {settings.nextNumber}. USt-IdNr. und Steuernummer bleiben leer, bis sie hier eingetragen werden. E-Mail-Versand ist nicht angebunden.</p>
          <button className="w-fit rounded-full bg-forest px-4 py-2 text-sm text-white" type="submit">Speichern</button>
        </form>
      ) : null}
      <form className="grid gap-2 rounded-2xl border border-forest/10 bg-white p-4 md:grid-cols-4" onSubmit={(event) => event.preventDefault()}>
        <input className="rounded-xl border border-forest/15 px-3 py-2 text-sm" placeholder="Nummer, Auftrag, Name, E-Mail" value={q} onChange={(event) => { setPage(1); setQ(event.target.value); }} />
        <select className="rounded-xl border border-forest/15 px-3 py-2 text-sm" value={paymentStatus} onChange={(event) => { setPage(1); setPaymentStatus(event.target.value); }}>
          <option value="">Zahlungsstatus</option>
          <option value="PAID">Bezahlt</option>
          <option value="UNPAID">Unbezahlt</option>
          <option value="PENDING">Ausstehend</option>
          <option value="FAILED">Fehlgeschlagen</option>
        </select>
        <select className="rounded-xl border border-forest/15 px-3 py-2 text-sm" value={paymentMethod} onChange={(event) => { setPage(1); setPaymentMethod(event.target.value); }}>
          <option value="">Zahlungsart</option>
          <option value="CASH">Bar</option>
          <option value="PAYPAL">PayPal</option>
        </select>
        <select className="rounded-xl border border-forest/15 px-3 py-2 text-sm" value={invoiceStatus} onChange={(event) => { setPage(1); setInvoiceStatus(event.target.value); }}>
          <option value="">Rechnungsstatus</option>
          <option value="ISSUED">Ausgestellt</option>
          <option value="CANCELLED">Storniert</option>
        </select>
        <input type="date" className="rounded-xl border border-forest/15 px-3 py-2 text-sm" value={from} onChange={(event) => { setPage(1); setFrom(event.target.value); }} />
        <input type="date" className="rounded-xl border border-forest/15 px-3 py-2 text-sm" value={to} onChange={(event) => { setPage(1); setTo(event.target.value); }} />
        <select className="rounded-xl border border-forest/15 px-3 py-2 text-sm" value={sort} onChange={(event) => setSort(event.target.value)}>
          <option value="newest">Neueste</option>
          <option value="oldest">Älteste</option>
          <option value="total">Betrag</option>
          <option value="number">Nummer</option>
          <option value="customer">Kunde</option>
        </select>
      </form>
      <div className="min-w-0 overflow-x-auto rounded-2xl border border-forest/10 bg-white">
        <table className="min-w-[860px] w-full text-left text-sm">
          <thead className="border-b border-forest/10 text-mute">
            <tr>
              <th className="px-3 py-3">Rechnung</th>
              <th>Auftrag</th>
              <th>Kunde</th>
              <th>Datum</th>
              <th>Zahlung</th>
              <th>Status</th>
              <th>Druck</th>
              <th>Betrag</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {data?.items.map((invoice) => (
              <tr key={invoice.id} className="border-b border-forest/5">
                <td className="px-3 py-3 font-medium">{invoice.number}</td>
                <td>{orderCode(invoice.orderPublicNumber)}</td>
                <td>{invoice.customerName}</td>
                <td>{formatGermanDate(invoice.issuedAt)}</td>
                <td>{methodLabel[invoice.paymentMethod] ?? invoice.paymentMethod}<br />{paymentLabel[invoice.paymentStatus] ?? invoice.paymentStatus}</td>
                <td>{invoice.kind === "CREDIT_NOTE" ? "Gutschrift" : invoice.status === "CANCELLED" ? "Storniert" : "Ausgestellt"}</td>
                <td title={invoice.printStatus?.lastError ?? ""}>{invoice.printStatus?.statusLabel ?? "Kein Auftrag"}</td>
                <td>{formatEuro(invoice.totalCents)}</td>
                <td className="space-x-2 whitespace-nowrap pr-3 text-right">
                  <button className="underline" type="button" onClick={() => openInvoice(invoice.id).catch((caught) => setError(caught instanceof Error ? caught.message : "Öffnen fehlgeschlagen."))}>Ansehen</button>
                  <button className="underline" type="button" onClick={() => api(`/api/admin/printing/reprint`, { method: "POST", body: JSON.stringify({ invoiceId: invoice.id }) }).then(() => { setNotice("POS-Bon-Nachdruck liegt in der Warteschlange."); setTick((value) => value + 1); }).catch((caught) => setError(caught instanceof Error ? caught.message : "Nachdruck fehlgeschlagen."))}>Bon nachdrucken</button>
                  <button className="underline" type="button" onClick={() => window.open(`/admin/invoices/${invoice.id}/print`, "_blank", "noopener")}>Drucken</button>
                  <button className="underline" type="button" onClick={() => downloadPdf(invoice).catch((caught) => setError(caught instanceof Error ? caught.message : "PDF fehlgeschlagen."))}>PDF</button>
                </td>
              </tr>
            ))}
            {data && data.items.length === 0 ? <tr><td className="px-3 py-6 text-mute" colSpan={9}>Keine Rechnungen für diese Auswahl.</td></tr> : null}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3 text-sm">
        <button className="rounded-full border border-forest/15 px-3 py-1" type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Zurück</button>
        <span>Seite {page} von {pages}</span>
        <button className="rounded-full border border-forest/15 px-3 py-1" type="button" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Weiter</button>
      </div>
      {selected ? (
        <section ref={selectedRef} className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <InvoiceDocument invoice={selected} />
          <aside className="space-y-3 rounded-2xl border border-forest/10 bg-white p-4 text-sm">
            <p className="font-medium">Aktionen</p>
            <button className="block underline" type="button" onClick={() => window.open(`/admin/invoices/${selected.id}/print`, "_blank", "noopener")}>Drucken</button>
            <button className="block underline" type="button" onClick={() => downloadPdf(selected).catch((caught) => setError(caught instanceof Error ? caught.message : "PDF fehlgeschlagen."))}>PDF herunterladen</button>
            <button className="block underline" type="button" onClick={() => window.dispatchEvent(new CustomEvent("pb-admin-nav", { detail: { section: "sales-orders" } }))}>Auftrag ansehen</button>
            {selected.kind === "INVOICE" && selected.status === "ISSUED" && selected.paymentMethod === "CASH" && selected.paymentStatus !== "PAID" ? (
              <button
                className="block underline"
                type="button"
                onClick={() => {
                  api(`/api/admin/invoices/${selected.id}/collect-cash`, { method: "POST", body: JSON.stringify({ collected: true }) })
                    .then(() => openInvoice(selected.id))
                    .then(() => { setTick((value) => value + 1); setNotice("Barzahlung wurde über die bestehende Kasse erfasst."); })
                    .catch((caught) => setError(caught instanceof Error ? caught.message : "Kassieren fehlgeschlagen."));
                }}
              >Barzahlung erfassen</button>
            ) : null}
            <p className="text-xs text-mute">PayPal wird nur bezahlt, wenn die bestehende Prüfung die Zahlung bestätigt. Eine eingereichte Transaktionsnummer allein gilt nicht als Zahlung. E-Mail-Versand ist nicht eingerichtet. Erstattungen sind im Zahlungssystem nicht vorgesehen.</p>
            <p className="font-medium">Verlauf</p>
            <ul className="space-y-2">
              {selected.events.map((event) => (
                <li key={event.id}>
                  <span className="text-mute">{formatGermanDate(event.createdAt)}</span> {event.detail || event.type}
                </li>
              ))}
            </ul>
          </aside>
        </section>
      ) : null}
    </div>
  );
}
