"use client";

import { api } from "@/lib/api";
import { formatEuro } from "@/lib/format";
import { startPolling } from "@/lib/order-sync-client";
import { ADMIN_STATUS_OPTIONS, adminStatusChoices, statusLabel } from "@pizzablitz/shared";
import { useEffect, useRef, useState } from "react";

const orderSyncMemory = {
  since: null as string | null,
  sinceId: null as string | null,
  known: new Set<string>(),
  reconcileAt: 0,
};

function beep() {
  const context = new AudioContext();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.frequency.value = 880;
  gain.gain.value = 0.04;
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + 0.18);
  oscillator.onended = () => void context.close();
}

type Queue = "all" | "pending" | "active" | "completed" | "rejected" | "cancelled";

type OrderItem = {
  id: string;
  quantity: number;
  productName: string;
  variantLabel: string;
  lineTotalCents: number;
  customizationJson: { choices?: { label: string }[]; extras?: { name: string }[] } | null;
};

export type DeskOrder = {
  id: string;
  publicNumber: number;
  orderCode: string;
  source?: string;
  status: string;
  fulfillment: string;
  customerFirstName: string;
  customerLastName: string;
  customerPhone: string;
  customerEmail: string | null;
  street: string;
  postalCode: string;
  city: string;
  distanceKm?: number | null;
  notes: string;
  subtotalCents: number;
  discountCents?: number;
  couponCode?: string | null;
  totalCents: number;
  deliveryFeeCents: number;
  createdAt: string;
  items: OrderItem[];
  deliveryArea?: { locality: string } | null;
  payment?: {
    method: string;
    status: string;
    paidAt?: string | null;
    providerReference?: string | null;
    referenceSubmittedAt?: string | null;
    verifiedAt?: string | null;
    verifiedByUser?: { id: string; email: string; firstName: string; lastName: string } | null;
    events?: { id: string; type: string; actorRole: string; detail: string | null; createdAt: string }[];
  } | null;
  paypalPayment?: {
    mode: "manual";
    receiverEmail: string;
    currency: "EUR";
    amountCents: number;
    status: string;
    transactionId?: string | null;
    referenceSubmittedAt?: string | null;
    verifiedAt?: string | null;
    paidAt?: string | null;
    verifiedBy?: { id: string; email: string; name: string } | null;
    events?: { id: string; type: string; actorRole: string; detail: string | null; createdAt: string }[];
  } | null;
  promisedAt?: string | null;
  statusEvents?: { id: string; status: string; createdAt: string }[];
};

type Page = {
  items: DeskOrder[];
  total: number;
  page: number;
  pageSize: number;
  stats?: {
    pending: number;
    active: number;
    completed: number;
    rejected: number;
    cancelled: number;
    averageDistanceKm: number | null;
    deliveryFeeCents: number;
  };
};

const paymentMethodLabel: Record<string, string> = { CASH: "Bar", PAYPAL: "PayPal", CARD: "Karte", SOFORT: "Sofort" };
const paymentStatusLabel: Record<string, string> = { UNPAID: "Unbezahlt", NOT_CONFIGURED: "Nicht konfiguriert", PENDING: "Offen", PAID: "Bezahlt", FAILED: "Fehlgeschlagen" };
const queues: { id: Queue; label: string }[] = [
  { id: "all", label: "Alle" },
  { id: "pending", label: "Ausstehend" },
  { id: "active", label: "Aktiv" },
  { id: "completed", label: "Abgeschlossen" },
  { id: "rejected", label: "Abgelehnt" },
  { id: "cancelled", label: "Storniert" },
];

function berlinTime(value: string) {
  return new Date(value).toLocaleString("de-DE", { timeZone: "Europe/Berlin" });
}

function BinIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 7h16M9 7V5h6v2M7 7l1 13h8l1-13M10 11v6M14 11v6" />
    </svg>
  );
}

function isFresh(order: DeskOrder, freshIds: string[]) {
  return order.status === "PENDING" && (freshIds.includes(order.id) || Date.now() - new Date(order.createdAt).getTime() < 15 * 60 * 1000);
}

export function OrderDesk({ mode, refreshKey, freshIds }: { mode: "orders" | "deliveries"; refreshKey: number; freshIds: string[] }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [fulfillment, setFulfillment] = useState("");
  const [source, setSource] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState("newest");
  const [queue, setQueue] = useState<Queue>("all");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<DeskOrder | null>(null);
  const [detailError, setDetailError] = useState("");
  const detailRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [localFresh, setLocalFresh] = useState<string[]>([]);
  const shownFresh = mode === "orders" ? localFresh : freshIds;
  const onScreen = useRef(true);

  useEffect(() => {
    if (mode !== "orders") return;
    onScreen.current = true;
    const stop = startPolling({
      intervalMs: 2500,
      pauseWhenHidden: true,
      onTick: async (signal) => {
        if (!onScreen.current) return;
        const params = new URLSearchParams();
        if (orderSyncMemory.since) params.set("since", orderSyncMemory.since);
        if (orderSyncMemory.sinceId) params.set("sinceId", orderSyncMemory.sinceId);
        const data = await api<{
          items: Array<{ id: string; status: string; createdAt: string; archivedAt?: string | null }>;
          nextSince: string | null;
          nextSinceId: string | null;
        }>(`/api/admin/orders/sync?${params}`, { signal });
        if (!onScreen.current) return;
        let bumped = false;
        for (const order of data.items) {
          if (order.archivedAt) continue;
          const isNew = !orderSyncMemory.known.has(order.id);
          orderSyncMemory.known.add(order.id);
          if (isNew && order.status === "PENDING") {
            setLocalFresh((current) => (current.includes(order.id) ? current : [order.id, ...current].slice(0, 30)));
            if (window.localStorage.getItem("pb-order-sound") === "1") beep();
          }
          bumped = true;
        }
        if (data.nextSince) {
          orderSyncMemory.since = data.nextSince;
          orderSyncMemory.sinceId = data.nextSinceId;
        }
        const now = Date.now();
        if (bumped || now - orderSyncMemory.reconcileAt > 60_000) {
          orderSyncMemory.reconcileAt = now;
          setRevision((value) => value + 1);
        }
      },
    });
    return () => {
      onScreen.current = false;
      stop();
    };
  }, [mode]);

  function resetPage() {
    setPage(1);
    setSelectedId(null);
  }

  useEffect(() => {
    const params = new URLSearchParams({ sort, page: String(page), pageSize: "20" });
    if (q.trim()) params.set("q", q.trim());
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (mode === "orders") {
      if (status) params.set("status", status);
      if (fulfillment) params.set("fulfillment", fulfillment);
      if (source) params.set("source", source);
    } else {
      params.set("queue", queue);
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    api<Page>(`/api/admin/${mode === "orders" ? "orders" : "deliveries"}?${params.toString()}`)
      .then((next) => { if (!cancelled) setData(next); })
      .catch((caught) => { if (!cancelled) setError(caught instanceof Error ? caught.message : "Die Liste konnte nicht geladen werden."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [mode, q, status, fulfillment, source, from, to, sort, queue, page, refreshKey, revision]);

  useEffect(() => {
    if (!selectedId) { setSelected(null); setDetailError(""); return; }
    let cancelled = false;
    setDetailError("");
    api<DeskOrder>(`/api/admin/orders/${selectedId}`)
      .then((order) => { if (!cancelled) setSelected(order); })
      .catch((caught) => {
        if (!cancelled) {
          setSelected(null);
          setDetailError(caught instanceof Error ? caught.message : "The order could not be opened.");
        }
      });
    return () => { cancelled = true; };
  }, [selectedId, refreshKey]);

  useEffect(() => {
    if (!selectedId || !window.matchMedia("(max-width: 1023px)").matches) return;
    detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [selectedId, selected, detailError]);

  async function updateStatus(id: string, nextStatus: string) {
    setError("");
    try {
      const updated = await api<DeskOrder>(`/api/admin/orders/${id}`, { method: "PATCH", body: JSON.stringify({ status: nextStatus }) });
      setSelected(updated);
      setData((current) => current ? { ...current, items: current.items.map((order) => order.id === id ? { ...order, status: updated.status } : order) } : current);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Der Status wurde nicht geändert.");
    }
  }

  async function collectCash(id: string) {
    setError("");
    try {
      const updated = await api<DeskOrder>(`/api/admin/orders/${id}/payment`, { method: "POST", body: JSON.stringify({ collected: true }) });
      setSelected(updated);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Die Barzahlung wurde nicht als kassiert gespeichert.");
    }
  }

  async function verifyPaypal(id: string) {
    setError("");
    try {
      const updated = await api<DeskOrder>(`/api/admin/orders/${id}/paypal/verify`, { method: "POST", body: JSON.stringify({ verified: true }) });
      setSelected(updated);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Die PayPal-Zahlung wurde nicht bestätigt.");
    }
  }

  async function removeOrder(order: DeskOrder) {
    if (deleting) return;
    if (!window.confirm(`Bestellung von ${order.customerFirstName} ${order.customerLastName} ins geschützte Archiv verschieben? Sie bleibt gespeichert und verschwindet nur aus dieser Liste.`)) return;
    setDeleting(order.id);
    setError("");
    try {
      await api(`/api/admin/orders/${order.id}`, { method: "DELETE" });
      if (selectedId === order.id) {
        setSelectedId(null);
        setSelected(null);
      }
      if ((data?.items.length ?? 0) <= 1 && page > 1) setPage((value) => value - 1);
      setRevision((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Die Bestellung wurde nicht archiviert.");
    } finally {
      setDeleting(null);
    }
  }

  async function removeAllOrders() {
    if (deleting || !data?.total) return;
    if (!window.confirm("Alle Bestellungen dieser Auswahl ins geschützte Archiv verschieben? Sie bleiben gespeichert und werden nur aus der normalen Liste entfernt. Das betrifft die gesamte Auswahl, nicht nur diese Seite.")) return;
    setDeleting("all");
    setError("");
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (status) params.set("status", status);
      if (fulfillment) params.set("fulfillment", fulfillment);
      if (source) params.set("source", source);
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      await api(`/api/admin/orders?${params.toString()}`, { method: "DELETE" });
      setSelectedId(null);
      setSelected(null);
      if (page !== 1) setPage(1);
      setRevision((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Die Bestellungen wurden nicht archiviert.");
    } finally {
      setDeleting(null);
    }
  }

  async function failPaypal(id: string) {
    setError("");
    try {
      const updated = await api<DeskOrder>(`/api/admin/orders/${id}/paypal/fail`, { method: "POST", body: JSON.stringify({ failed: true }) });
      setSelected(updated);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Die PayPal-Zahlung wurde nicht als fehlgeschlagen markiert.");
    }
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">Suche
          <input value={q} onChange={(event) => { setQ(event.target.value); resetPage(); }} placeholder="Name, Telefon" className="mt-1 block w-56 rounded-lg border border-neutral-200 px-3 py-2" />
        </label>
        {mode === "orders" ? (
          <>
            <label className="text-sm">Status
              <select value={status} onChange={(event) => { setStatus(event.target.value); resetPage(); }} className="mt-1 block rounded-lg border border-neutral-200 px-2 py-2">
                <option value="">Alle</option>
                {ADMIN_STATUS_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>
            <label className="text-sm">Art
              <select value={fulfillment} onChange={(event) => { setFulfillment(event.target.value); resetPage(); }} className="mt-1 block rounded-lg border border-neutral-200 px-2 py-2">
                <option value="">Alle</option>
                <option value="DELIVERY">Lieferung</option>
                <option value="PICKUP">Abholung</option>
              </select>
            </label>
            <label className="text-sm">Quelle
              <select value={source} onChange={(event) => { setSource(event.target.value); resetPage(); }} className="mt-1 block rounded-lg border border-neutral-200 px-2 py-2">
                <option value="">Alle</option>
                <option value="WEBSITE">Website</option>
                <option value="PHONE">Telefon</option>
                <option value="WALK_IN">Vor Ort</option>
              </select>
            </label>
          </>
        ) : null}
        <label className="text-sm">Von <input type="date" value={from} onChange={(event) => { setFrom(event.target.value); resetPage(); }} className="mt-1 block rounded-lg border border-neutral-200 px-2 py-2" /></label>
        <label className="text-sm">Bis <input type="date" value={to} onChange={(event) => { setTo(event.target.value); resetPage(); }} className="mt-1 block rounded-lg border border-neutral-200 px-2 py-2" /></label>
        <label className="text-sm">Sortierung
          <select value={sort} onChange={(event) => { setSort(event.target.value); resetPage(); }} className="mt-1 block rounded-lg border border-neutral-200 px-2 py-2">
            <option value="newest">Neueste</option>
            <option value="oldest">Älteste</option>
          </select>
        </label>
        {mode === "orders" ? (
          <button
            type="button"
            onClick={removeAllOrders}
            disabled={!data?.total || deleting !== null}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#C8102E] px-3 text-sm text-white disabled:opacity-40"
          >
            <BinIcon />
            {deleting === "all" ? "Wird verschoben…" : "Alle löschen"}
          </button>
        ) : null}
      </div>
      {mode === "deliveries" && data?.stats ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {queues.filter((item) => item.id !== "all").map((item) => (
            <button key={item.id} type="button" onClick={() => { setQueue(item.id); resetPage(); }} className={`rounded-xl border p-4 text-left shadow-sm ${queue === item.id ? "border-[#C8102E] bg-[#C8102E] text-white" : "border-neutral-200 bg-white"}`}>
              <p className="text-xs uppercase tracking-[0.14em]">{item.label}</p>
              <p className="mt-2 font-display text-3xl">{data.stats?.[item.id as Exclude<Queue, "all">] ?? 0}</p>
            </button>
          ))}
          <article className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
            <p className="text-xs uppercase tracking-[0.14em] text-neutral-500">Ø Entfernung</p>
            <p className="mt-2 font-display text-3xl">{data.stats.averageDistanceKm == null ? "—" : `${data.stats.averageDistanceKm.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`}</p>
          </article>
          <article className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
            <p className="text-xs uppercase tracking-[0.14em] text-neutral-500">Liefergebühren</p>
            <p className="mt-2 font-display text-3xl">{formatEuro(data.stats.deliveryFeeCents)}</p>
            <p className="mt-1 text-xs text-neutral-500">Ohne abgelehnte und stornierte Lieferungen</p>
          </article>
        </div>
      ) : null}
      {mode === "deliveries" ? (
        <div className="flex flex-wrap gap-2">
          {queues.map((item) => (
            <button key={item.id} type="button" onClick={() => { setQueue(item.id); resetPage(); }} className={`min-h-10 rounded-lg px-3 text-sm ${queue === item.id ? "bg-[#1C1F22] text-white" : "border border-neutral-200 bg-white"}`}>{item.label}</button>
          ))}
        </div>
      ) : null}
      {error ? <p className="rounded-xl bg-white p-4 text-sm text-[#C8102E]">{error}</p> : null}
      {loading && !data ? <p className="text-sm text-neutral-500">Wird geladen…</p> : null}
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-neutral-200 text-neutral-500">
              <tr>
                <th className="p-3">Kunde</th><th>Telefon</th><th>{mode === "deliveries" ? "Adresse" : "Art"}</th><th>Zeit</th><th>Status</th><th>Summe</th>{mode === "orders" ? <th className="w-12 p-3"><span className="sr-only">Löschen</span></th> : null}
              </tr>
            </thead>
            <tbody>
              {data?.items.map((order) => (
                <tr key={order.id} onClick={() => setSelectedId(order.id)} className={`cursor-pointer border-b border-neutral-100 ${isFresh(order, shownFresh) ? "bg-[#C8102E]/10" : selected?.id === order.id ? "bg-neutral-50" : ""}`}>
                  <td className="p-3 font-medium">{order.customerFirstName} {order.customerLastName}{isFresh(order, shownFresh) ? <span className="ml-2 rounded-full bg-[#C8102E] px-2 py-0.5 text-[11px] text-white">Neu</span> : null}{mode === "orders" && order.source && order.source !== "WEBSITE" ? <span className="ml-2 text-xs text-neutral-500">{order.source === "PHONE" ? "Telefon" : "Vor Ort"}</span> : null}</td>
                  <td>{order.customerPhone}</td>
                  <td>{mode === "deliveries" ? <>{order.street}, {order.postalCode} {order.city}<br /><span className="text-neutral-500">{order.deliveryArea?.locality ?? "—"}{typeof order.distanceKm === "number" ? ` · ${order.distanceKm.toLocaleString("de-DE", { maximumFractionDigits: 1 })} km` : ""} · {formatEuro(order.deliveryFeeCents)}</span></> : (order.fulfillment === "DELIVERY" ? "Lieferung" : "Abholung")}</td>
                  <td>{berlinTime(order.createdAt)}</td>
                  <td>{statusLabel(order.status, order.fulfillment)}</td>
                  <td>{formatEuro(order.totalCents)}</td>
                  {mode === "orders" ? (
                    <td className="p-3">
                      <button
                        type="button"
                        aria-label={`Bestellung von ${order.customerFirstName} ${order.customerLastName} archivieren`}
                        disabled={deleting !== null}
                        onClick={(event) => {
                          event.stopPropagation();
                          void removeOrder(order);
                        }}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#C8102E] hover:bg-[#C8102E]/10 disabled:opacity-40"
                      >
                        <BinIcon />
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
          {data && !data.items.length ? <p className="p-6 text-sm text-neutral-500">Keine Einträge für diese Auswahl.</p> : null}
        </div>
        <div ref={detailRef} className="min-w-0 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
          <OrderDetail order={selected} error={detailError} onStatus={updateStatus} onCollect={collectCash} onVerifyPaypal={verifyPaypal} onFailPaypal={failPaypal} />
        </div>
      </div>
      <div className="flex items-center justify-between text-sm">
        <p className="text-neutral-500">{data ? `${data.total} Einträge` : ""}</p>
        <div className="flex gap-2">
          <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="rounded-lg border border-neutral-200 bg-white px-3 py-2 disabled:opacity-40">Zurück</button>
          <span className="px-2 py-2">{page} / {pages}</span>
          <button type="button" disabled={page >= pages} onClick={() => setPage((value) => value + 1)} className="rounded-lg border border-neutral-200 bg-white px-3 py-2 disabled:opacity-40">Weiter</button>
        </div>
      </div>
    </div>
  );
}

type PrintResult = { invoiceId: string; job: { statusLabel: string; printerConnected: boolean } | null };

function OrderPrintActions({ orderId }: { orderId: string }) {
  const [busy, setBusy] = useState<"" | "receipt" | "invoice">("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => setMessage(null), [orderId]);

  async function printReceipt() {
    setBusy("receipt");
    setMessage(null);
    try {
      const result = await api<PrintResult>(`/api/admin/orders/${orderId}/print`, { method: "POST", body: JSON.stringify({ target: "receipt" }) });
      setMessage({
        text: result.job?.printerConnected
          ? "Bon an den Drucker im Laden geschickt."
          : "Bon liegt in der Warteschlange. Er druckt, sobald die Drucker-App im Laden verbunden ist (Admin → Drucker).",
        error: false,
      });
    } catch (caught) {
      const text =
        caught instanceof Error && /failed to fetch|networkerror|load failed/i.test(caught.message)
          ? "Keine Verbindung zum Server. Bon wurde nicht gesendet."
          : caught instanceof Error
            ? caught.message
            : "Bon konnte nicht gedruckt werden.";
      setMessage({ text, error: true });
    } finally {
      setBusy("");
    }
  }

  async function printInvoice() {
    // Open the tab inside the click so the browser does not block it as a popup.
    const tab = window.open("about:blank", "_blank");
    setBusy("invoice");
    setMessage(null);
    try {
      const result = await api<PrintResult>(`/api/admin/orders/${orderId}/print`, { method: "POST", body: JSON.stringify({ target: "invoice" }) });
      const url = `/admin/invoices/${result.invoiceId}/print`;
      if (tab) tab.location.href = url;
      else window.location.href = url;
    } catch (caught) {
      tab?.close();
      const text =
        caught instanceof Error && /failed to fetch|networkerror|load failed/i.test(caught.message)
          ? "Keine Verbindung zum Server. Rechnung konnte nicht geöffnet werden."
          : caught instanceof Error
            ? caught.message
            : "Rechnung konnte nicht geöffnet werden.";
      setMessage({ text, error: true });
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-neutral-200 p-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => void printReceipt()}
          className="rounded-lg bg-[#C8102E] px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {busy === "receipt" ? "Wird gesendet…" : "Bon drucken"}
        </button>
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => void printInvoice()}
          className="rounded-lg border border-neutral-300 px-3 py-2 text-sm disabled:opacity-50"
        >
          {busy === "invoice" ? "Wird geöffnet…" : "Rechnung drucken (A4)"}
        </button>
      </div>
      <p className="mt-2 text-xs text-neutral-500">
        Bondrucker (POS-80): immer „Bon drucken“. „Rechnung drucken (A4)“ nur für einen normalen A4-Drucker – auf dem Bondrucker
        wird die Schrift winzig und unlesbar.
      </p>
      {message ? (
        <p role="status" className={`mt-2 text-xs ${message.error ? "text-[#C8102E]" : "text-neutral-600"}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}

function OrderDetail({
  order,
  error = "",
  onStatus,
  onCollect,
  onVerifyPaypal,
  onFailPaypal,
}: {
  order: DeskOrder | null;
  error?: string;
  onStatus: (id: string, status: string) => Promise<void>;
  onCollect: (id: string) => Promise<void>;
  onVerifyPaypal: (id: string) => Promise<void>;
  onFailPaypal: (id: string) => Promise<void>;
}) {
  if (!order) return <aside className="rounded-xl border border-dashed border-neutral-300 bg-white p-4 text-sm text-neutral-500">{error || "Bestellung auswählen, um die Details zu sehen."}</aside>;
  const paypal = order.paypalPayment;
  const payment = order.payment;
  return (
    <aside className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <h2 className="font-display text-2xl">{order.customerFirstName} {order.customerLastName}</h2>
      <p className="text-sm text-neutral-500">{order.customerFirstName} {order.customerLastName} · {order.customerPhone}</p>
      {order.customerEmail ? <p className="text-sm text-neutral-500">{order.customerEmail}</p> : null}
      <OrderPrintActions orderId={order.id} />
      <p className="mt-2 text-sm">{order.fulfillment === "DELIVERY" ? "Lieferung" : "Abholung"} · {berlinTime(order.createdAt)}</p>
      <p className="text-sm">{order.street}, {order.postalCode} {order.city} {order.deliveryArea ? `· ${order.deliveryArea.locality}` : ""}{typeof order.distanceKm === "number" ? ` · ${order.distanceKm.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km` : ""}</p>
      <label className="mt-3 block text-sm">Status
        <select
          value={order.status}
          disabled={adminStatusChoices(order.status).length <= 1}
          onChange={(event) => void onStatus(order.id, event.target.value)}
          className="mt-1 w-full rounded-lg border border-neutral-200 px-2 py-2 disabled:opacity-60"
        >
          {adminStatusChoices(order.status).map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
      </label>
      <ul className="mt-3 space-y-1 text-sm">
        {order.items.map((item) => (
          <li key={item.id}>{item.quantity}× {item.productName} ({item.variantLabel}) · {formatEuro(item.lineTotalCents)}{item.customizationJson?.choices?.length ? ` · ${item.customizationJson.choices.map((choice) => choice.label).join(", ")}` : ""}{item.customizationJson?.extras?.length ? ` · ${item.customizationJson.extras.map((extra) => extra.name).join(", ")}` : ""}</li>
        ))}
      </ul>
      <p className="mt-3 text-sm">Zahlung {paymentMethodLabel[payment?.method ?? ""] ?? payment?.method} · {paymentStatusLabel[payment?.status ?? ""] ?? payment?.status}{payment?.paidAt ? ` · ${berlinTime(payment.paidAt)}` : ""}</p>
      {payment?.method === "CASH" && payment.status !== "PAID" && order.status !== "REJECTED" && order.status !== "CANCELLED" ? (
        <button type="button" className="mt-2 rounded-lg bg-[#1C1F22] px-3 py-2 text-sm text-white" onClick={() => void onCollect(order.id)}>Als kassiert markieren</button>
      ) : null}
      {payment?.method === "PAYPAL" ? (
        <div className="mt-3 space-y-2 rounded-lg border border-neutral-200 p-3 text-sm">
          <p className="font-medium">PayPal (manuell)</p>
          {paypal ? (
            <>
              <p>Sollbetrag: {formatEuro(paypal.amountCents)} {paypal.currency}</p>
              <p>Empfänger: <span className="break-all">{paypal.receiverEmail}</span></p>
            </>
          ) : null}
          <p>Transaktions-ID: {payment.providerReference || paypal?.transactionId || "— noch nicht gemeldet"}</p>
          {payment.referenceSubmittedAt ? <p className="text-neutral-500">Gemeldet: {berlinTime(payment.referenceSubmittedAt)}</p> : null}
          {payment.verifiedAt ? (
            <p className="text-neutral-500">
              Bestätigt: {berlinTime(payment.verifiedAt)}
              {paypal?.verifiedBy ? ` · ${paypal.verifiedBy.name || paypal.verifiedBy.email}` : payment.verifiedByUser ? ` · ${payment.verifiedByUser.firstName} ${payment.verifiedByUser.lastName}` : ""}
            </p>
          ) : null}
          {payment.status !== "PAID" && payment.status !== "FAILED" && order.status !== "REJECTED" && order.status !== "CANCELLED" ? (
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={!payment.providerReference && !paypal?.transactionId}
                className="rounded-lg bg-[#1C1F22] px-3 py-2 text-sm text-white disabled:opacity-40"
                onClick={() => void onVerifyPaypal(order.id)}
              >
                In PayPal geprüft · als bezahlt markieren
              </button>
              <button type="button" className="rounded-lg border border-neutral-300 px-3 py-2 text-sm" onClick={() => void onFailPaypal(order.id)}>
                Als fehlgeschlagen markieren
              </button>
            </div>
          ) : null}
          {(paypal?.events ?? payment.events)?.length ? (
            <ol className="space-y-1 pt-1 text-xs text-neutral-500">
              {(paypal?.events ?? payment.events ?? []).map((event) => (
                <li key={event.id}>{berlinTime(event.createdAt)} · {event.type}{event.detail ? ` · ${event.detail}` : ""}</li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}
      {order.promisedAt ? <p className="mt-2 text-sm">Zusage bis {berlinTime(order.promisedAt)}</p> : null}
      <p className="text-sm">Zwischensumme {formatEuro(order.subtotalCents)}{order.discountCents ? ` · Gutschein ${order.couponCode ?? ""} −${formatEuro(order.discountCents)}` : ""} · Lieferung {formatEuro(order.deliveryFeeCents)} · Gesamt {formatEuro(order.totalCents)}</p>
      {order.notes ? <p className="mt-2 text-sm text-neutral-600">Hinweis: {order.notes}</p> : null}
      {order.statusEvents?.length ? (
        <ol className="mt-3 space-y-1 text-xs text-neutral-500">
          {order.statusEvents.map((event) => <li key={event.id}>{berlinTime(event.createdAt)} · {statusLabel(event.status, order.fulfillment)}</li>)}
        </ol>
      ) : null}
    </aside>
  );
}
