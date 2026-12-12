"use client";

import { api } from "@/lib/api";
import { formatEuro } from "@/lib/format";
import { statusLabel } from "@pizzablitz/shared";
import { Fragment, useEffect, useState } from "react";
import type { DeskOrder } from "./OrderDesk";

type ArchiveOrder = DeskOrder & {
  source?: string;
  archivedAt?: string | null;
  archiveReason?: string;
  archivedBy?: { firstName: string; lastName: string; email: string } | null;
  invoices?: { id: string; number: string; kind: string; totalCents: number; paymentStatus: string; issuedAt: string }[];
};

type Page = { items: ArchiveOrder[]; total: number; page: number; pageSize: number };

const sourceLabel: Record<string, string> = { WEBSITE: "Website", PHONE: "Telefon", WALK_IN: "Vor Ort" };
const payLabel: Record<string, string> = { CASH: "Bar", PAYPAL: "PayPal", CARD: "Karte", SOFORT: "Sofort" };
const payStatus: Record<string, string> = { UNPAID: "Unbezahlt", PENDING: "Offen", PAID: "Bezahlt", FAILED: "Fehlgeschlagen", NOT_CONFIGURED: "Nicht konfiguriert" };
const PURGE_PHRASE = "DELETE ALL ARCHIVED ORDERS";

function when(value?: string | null) {
  return value ? new Date(value).toLocaleString("de-DE", { timeZone: "Europe/Berlin" }) : "—";
}

export function ArchiveDesk({ onLocked }: { onLocked: () => void }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [fulfillment, setFulfillment] = useState("");
  const [source, setSource] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ArchiveOrder | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);

  function locked(caught: unknown) {
    if (caught instanceof Error && caught.message.includes("Archiv-Anmeldung")) {
      onLocked();
      return true;
    }
    return false;
  }

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: "20", sort: "newest" });
    if (q.trim()) params.set("q", q.trim());
    if (status) params.set("status", status);
    if (fulfillment) params.set("fulfillment", fulfillment);
    if (source) params.set("source", source);
    if (paymentMethod) params.set("paymentMethod", paymentMethod);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    let cancelled = false;
    setLoading(true);
    api<Page>(`/api/admin/archive/orders?${params}`)
      .then((next) => { if (!cancelled) setData(next); })
      .catch((caught) => {
        if (cancelled || locked(caught)) return;
        setError(caught instanceof Error ? caught.message : "Das Archiv konnte nicht geladen werden.");
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [q, status, fulfillment, source, paymentMethod, from, to, page, busy]);

  useEffect(() => {
    if (!openId) { setDetail(null); return; }
    let cancelled = false;
    api<ArchiveOrder>(`/api/admin/archive/orders/${openId}`)
      .then((order) => { if (!cancelled) setDetail(order); })
      .catch((caught) => { if (!cancelled && !locked(caught)) setError(caught instanceof Error ? caught.message : "Die Bestellung konnte nicht geöffnet werden."); });
    return () => { cancelled = true; };
  }, [openId]);

  async function purge(body: { ids?: string[]; phrase?: string }) {
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/archive/orders/purge", { method: "POST", body: JSON.stringify({ ...body, confirm: true }) });
      setSelected([]);
      setOpenId(null);
      setPhrase("");
    } catch (caught) {
      if (!locked(caught)) setError(caught instanceof Error ? caught.message : "Die Bestellung wurde nicht gelöscht.");
    } finally {
      setBusy(false);
    }
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#C8102E]/30 bg-white p-4 text-sm">
        <p className="font-medium text-[#C8102E]">Endgültiges Löschen ist unwiderruflich.</p>
        <p className="mt-1 text-neutral-600">Bestellungen in dieser Liste sind nur aus der normalen Auftragsliste entfernt. Erst das Löschen hier entfernt sie aus der Datenbank.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">Suche
          <input value={q} onChange={(event) => { setQ(event.target.value); setPage(1); }} placeholder="Nummer, Name, Telefon, E-Mail" className="mt-1 block w-64 rounded-lg border border-neutral-200 px-3 py-2" />
        </label>
        <label className="text-sm">Status
          <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} className="mt-1 block rounded-lg border border-neutral-200 px-2 py-2">
            <option value="">Alle</option>
            <option value="PENDING">Ausstehend</option>
            <option value="ACCEPTED">Angenommen</option>
            <option value="PREPARING">In Zubereitung</option>
            <option value="OUT_FOR_DELIVERY">Unterwegs</option>
            <option value="READY_FOR_PICKUP">Abholbereit</option>
            <option value="COMPLETED">Abgeschlossen</option>
            <option value="REJECTED">Abgelehnt</option>
            <option value="CANCELLED">Storniert</option>
          </select>
        </label>
        <label className="text-sm">Art
          <select value={fulfillment} onChange={(event) => { setFulfillment(event.target.value); setPage(1); }} className="mt-1 block rounded-lg border border-neutral-200 px-2 py-2">
            <option value="">Alle</option>
            <option value="DELIVERY">Lieferung</option>
            <option value="PICKUP">Abholung</option>
          </select>
        </label>
        <label className="text-sm">Quelle
          <select value={source} onChange={(event) => { setSource(event.target.value); setPage(1); }} className="mt-1 block rounded-lg border border-neutral-200 px-2 py-2">
            <option value="">Alle</option>
            <option value="WEBSITE">Website</option>
            <option value="PHONE">Telefon</option>
            <option value="WALK_IN">Vor Ort</option>
          </select>
        </label>
        <label className="text-sm">Zahlung
          <select value={paymentMethod} onChange={(event) => { setPaymentMethod(event.target.value); setPage(1); }} className="mt-1 block rounded-lg border border-neutral-200 px-2 py-2">
            <option value="">Alle</option>
            <option value="CASH">Bar</option>
            <option value="PAYPAL">PayPal</option>
          </select>
        </label>
        <label className="text-sm">Von <input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} className="mt-1 block rounded-lg border border-neutral-200 px-2 py-2" /></label>
        <label className="text-sm">Bis <input type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} className="mt-1 block rounded-lg border border-neutral-200 px-2 py-2" /></label>
      </div>
      {error ? <p className="rounded-xl bg-white p-4 text-sm text-[#C8102E]">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!selected.length || busy} onClick={() => {
          if (window.confirm(`${selected.length} archivierte Bestellungen endgültig aus der Datenbank löschen? Das kann nicht rückgängig gemacht werden.`)) void purge({ ids: selected });
        }} className="rounded-lg border border-[#C8102E] px-3 py-2 text-sm text-[#C8102E] disabled:opacity-40">Auswahl endgültig löschen</button>
        <input value={phrase} onChange={(event) => setPhrase(event.target.value)} placeholder={PURGE_PHRASE} className="w-72 rounded-lg border border-neutral-200 px-3 py-2 text-sm" />
        <button type="button" disabled={phrase !== PURGE_PHRASE || busy || !data?.total} onClick={() => {
          if (window.confirm("Alle archivierten Bestellungen endgültig aus der Datenbank löschen? Das kann nicht rückgängig gemacht werden.")) void purge({ phrase });
        }} className="rounded-lg bg-[#C8102E] px-3 py-2 text-sm text-white disabled:opacity-40">Alle archivierten endgültig löschen</button>
      </div>
      {loading && !data ? <p className="text-sm text-neutral-500">Wird geladen…</p> : null}
      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="border-b border-neutral-200 text-neutral-500">
            <tr>
              <th className="p-3"></th>
              <th className="p-3">Bestellung</th>
              <th>Kunde</th>
              <th>Quelle</th>
              <th>Archiviert</th>
              <th>Summe</th>
            </tr>
          </thead>
          <tbody>
            {data?.items.map((order) => (
              <Fragment key={order.id}>
                <tr className="cursor-pointer border-b border-neutral-100" onClick={() => setOpenId(openId === order.id ? null : order.id)}>
                  <td className="p-3" onClick={(event) => event.stopPropagation()}>
                    <input type="checkbox" checked={selected.includes(order.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, order.id] : current.filter((id) => id !== order.id))} />
                  </td>
                  <td className="p-3 font-medium">{order.orderCode}</td>
                  <td>{order.customerFirstName} {order.customerLastName}<br /><span className="text-neutral-500">{order.customerPhone}</span></td>
                  <td>{sourceLabel[order.source ?? "WEBSITE"] ?? order.source}</td>
                  <td>{when(order.archivedAt)}</td>
                  <td>{formatEuro(order.totalCents)}</td>
                </tr>
                {openId === order.id && detail?.id === order.id ? (
                  <tr className="border-b border-neutral-100 bg-neutral-50">
                    <td colSpan={6} className="p-4">
                      <ArchiveDetail order={detail} busy={busy} onDelete={() => {
                        if (window.confirm(`Bestellung ${detail.orderCode} endgültig aus der Datenbank löschen? Das kann nicht rückgängig gemacht werden.`)) void purge({ ids: [detail.id] });
                      }} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
        {data && !data.items.length ? <p className="p-6 text-sm text-neutral-500">Keine archivierten Bestellungen.</p> : null}
      </div>
      <div className="flex items-center justify-between text-sm">
        <p className="text-neutral-500">{data ? `${data.total} archivierte Bestellungen` : ""}</p>
        <div className="flex gap-2">
          <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="rounded-lg border border-neutral-200 bg-white px-3 py-2 disabled:opacity-40">Zurück</button>
          <span className="px-2 py-2">{page} / {pages}</span>
          <button type="button" disabled={page >= pages} onClick={() => setPage((value) => value + 1)} className="rounded-lg border border-neutral-200 bg-white px-3 py-2 disabled:opacity-40">Weiter</button>
        </div>
      </div>
    </div>
  );
}

function ArchiveDetail({ order, onDelete, busy }: { order: ArchiveOrder; onDelete: () => void; busy: boolean }) {
  const extras = (item: DeskOrder["items"][number]) => {
    const custom = item.customizationJson;
    const names = [
      ...(custom?.choices ?? []).map((choice) => choice.label),
      ...(custom?.extras ?? []).map((extra) => extra.name),
    ];
    return names.filter(Boolean).join(", ");
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div>
        <p className="text-xs uppercase tracking-wide text-neutral-500">Kunde</p>
        <p className="mt-1">{order.customerFirstName} {order.customerLastName}</p>
        <p>{order.customerPhone}</p>
        <p>{order.customerEmail || "Keine E-Mail"}</p>
        <p className="mt-2">{order.fulfillment === "DELIVERY" ? `${order.street}, ${order.postalCode} ${order.city}` : "Abholung"}</p>
        {order.notes ? <p className="mt-2 text-neutral-600">Hinweis: {order.notes}</p> : null}
      </div>
      <div>
        <p className="text-xs uppercase tracking-wide text-neutral-500">Bestellung</p>
        <p className="mt-1">{order.orderCode} · {when(order.createdAt)} · {sourceLabel[order.source ?? "WEBSITE"]}</p>
        <p>{order.fulfillment === "DELIVERY" ? "Lieferung" : "Abholung"} · {statusLabel(order.status, order.fulfillment)}</p>
        <p>Zahlung: {payLabel[order.payment?.method ?? ""] ?? order.payment?.method ?? "—"} · {payStatus[order.payment?.status ?? ""] ?? order.payment?.status ?? "—"}</p>
        <p>Archiviert: {when(order.archivedAt)}{order.archivedBy ? ` von ${order.archivedBy.firstName} ${order.archivedBy.lastName}` : ""}</p>
        <ul className="mt-2 space-y-1">
          {order.items.map((item) => (
            <li key={item.id}>{item.quantity} × {item.productName} {item.variantLabel} {extras(item) ? `(${extras(item)})` : ""} · {formatEuro(item.lineTotalCents)}</li>
          ))}
        </ul>
        <p className="mt-2">Rabatt {formatEuro(order.discountCents ?? 0)} · Lieferung {formatEuro(order.deliveryFeeCents)} · Summe {formatEuro(order.totalCents)}</p>
        {order.invoices?.length ? <p className="mt-2">Rechnung: {order.invoices.map((invoice) => invoice.number).join(", ")}</p> : <p className="mt-2">Keine Rechnung</p>}
        <button type="button" disabled={busy} onClick={onDelete} className="mt-3 rounded-lg bg-[#C8102E] px-3 py-2 text-sm text-white disabled:opacity-40">Endgültig löschen</button>
      </div>
    </div>
  );
}
