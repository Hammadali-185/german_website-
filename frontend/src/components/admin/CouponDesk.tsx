"use client";

import { api } from "@/lib/api";
import { formatEuro } from "@/lib/format";
import { orderCode } from "@pizzablitz/shared";
import { useEffect, useState } from "react";

type Coupon = {
  id: string; code: string; type: "PERCENT" | "FIXED"; percentOff: number | null; amountOffCents: number | null;
  minimumSubtotalCents: number; startsAt: string | null; endsAt: string | null; active: boolean;
  maxRedemptions: number | null; perCustomerLimit: number | null; _count: { redemptions: number };
};
type Redemption = { id: string; discountCents: number; createdAt: string; order: { publicNumber: number; status: string; totalCents: number; customerPhone: string } };

function toLocalInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

export function CouponDesk({ refreshKey = 0 }: { refreshKey?: number }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: Coupon[]; total: number; pageSize: number } | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [history, setHistory] = useState<Redemption[]>([]);
  const [tick, setTick] = useState(0);
  const activeCoupon = data?.items.find((coupon) => coupon.id === selected) ?? null;

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (q.trim()) params.set("q", q.trim());
    let cancelled = false;
    api<{ items: Coupon[]; total: number; pageSize: number }>(`/api/admin/coupons?${params}`)
      .then((next) => { if (!cancelled) setData(next); })
      .catch((caught) => { if (!cancelled) setError(caught instanceof Error ? caught.message : "Gutscheine konnten nicht geladen werden."); });
    return () => { cancelled = true; };
  }, [q, page, tick, refreshKey]);

  useEffect(() => {
    if (!selected) { setHistory([]); return; }
    let cancelled = false;
    api<{ items: Redemption[] }>(`/api/admin/coupons/${selected}/redemptions?page=1&pageSize=20`)
      .then((next) => { if (!cancelled) setHistory(next.items); })
      .catch(() => { if (!cancelled) setHistory([]); });
    return () => { cancelled = true; };
  }, [selected, tick, refreshKey]);

  function bodyFromForm(form: FormData) {
    const type = String(form.get("type"));
    return {
      code: String(form.get("code")),
      type,
      percentOff: type === "PERCENT" ? Number(form.get("percent")) : null,
      amountOffCents: type === "FIXED" ? Math.round(Number(String(form.get("amount")).replace(",", ".")) * 100) : null,
      minimumSubtotalCents: Math.round(Number(String(form.get("minimum") || "0").replace(",", ".")) * 100),
      startsAt: form.get("starts") ? new Date(String(form.get("starts"))).toISOString() : null,
      endsAt: form.get("ends") ? new Date(String(form.get("ends"))).toISOString() : null,
      active: form.get("active") === "on",
      maxRedemptions: form.get("max") ? Number(form.get("max")) : null,
      perCustomerLimit: form.get("each") ? Number(form.get("each")) : null,
    };
  }

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="space-y-4">
        <form
          className="grid gap-2 rounded-2xl border border-forest/10 bg-white p-4 shadow-[0_12px_40px_rgba(16,36,28,0.06)] md:grid-cols-4"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const body = bodyFromForm(form);
            const request = activeCoupon
              ? api(`/api/admin/coupons/${activeCoupon.id}`, { method: "PATCH", body: JSON.stringify(body) })
              : api("/api/admin/coupons", { method: "POST", body: JSON.stringify(body) });
            request
              .then(() => {
                if (!activeCoupon) event.currentTarget.reset();
                setTick((value) => value + 1);
                setError("");
              })
              .catch((caught) => setError(caught instanceof Error ? caught.message : "Speichern fehlgeschlagen."));
          }}
        >
          <input key={activeCoupon?.id ?? "new-code"} name="code" required defaultValue={activeCoupon?.code ?? ""} placeholder="Code" className="rounded-xl border border-forest/15 px-3 py-2" />
          <select key={`type-${activeCoupon?.id ?? "new"}`} name="type" defaultValue={activeCoupon?.type ?? "PERCENT"} className="rounded-xl border border-forest/15 px-2 py-2">
            <option value="PERCENT">Prozent</option>
            <option value="FIXED">Festbetrag</option>
          </select>
          <input key={`percent-${activeCoupon?.id ?? "new"}`} name="percent" defaultValue={activeCoupon?.percentOff ?? ""} placeholder="Prozent" className="rounded-xl border border-forest/15 px-3 py-2" />
          <input key={`amount-${activeCoupon?.id ?? "new"}`} name="amount" defaultValue={activeCoupon?.amountOffCents != null ? (activeCoupon.amountOffCents / 100).toFixed(2) : ""} placeholder="Betrag EUR" className="rounded-xl border border-forest/15 px-3 py-2" />
          <input key={`minimum-${activeCoupon?.id ?? "new"}`} name="minimum" defaultValue={activeCoupon ? (activeCoupon.minimumSubtotalCents / 100).toFixed(2) : ""} placeholder="Mindestwert EUR" className="rounded-xl border border-forest/15 px-3 py-2" />
          <input key={`starts-${activeCoupon?.id ?? "new"}`} name="starts" type="datetime-local" defaultValue={toLocalInput(activeCoupon?.startsAt ?? null)} className="rounded-xl border border-forest/15 px-2 py-2" />
          <input key={`ends-${activeCoupon?.id ?? "new"}`} name="ends" type="datetime-local" defaultValue={toLocalInput(activeCoupon?.endsAt ?? null)} className="rounded-xl border border-forest/15 px-2 py-2" />
          <input key={`max-${activeCoupon?.id ?? "new"}`} name="max" defaultValue={activeCoupon?.maxRedemptions ?? ""} placeholder="Max. Einlösungen" className="rounded-xl border border-forest/15 px-3 py-2" />
          <input key={`each-${activeCoupon?.id ?? "new"}`} name="each" defaultValue={activeCoupon?.perCustomerLimit ?? ""} placeholder="Limit je Kunde" className="rounded-xl border border-forest/15 px-3 py-2" />
          <label className="text-sm"><input name="active" type="checkbox" defaultChecked={activeCoupon?.active ?? true} /> Aktiv</label>
          <div className="flex flex-wrap gap-2 md:col-span-2">
            <button className="rounded-full bg-brand px-4 py-2 text-sm text-white">{activeCoupon ? "Aktualisieren" : "Anlegen"}</button>
            {activeCoupon ? (
              <>
                <button type="button" className="rounded-full border border-forest/15 px-4 py-2 text-sm" onClick={() => setSelected(null)}>Neu</button>
                <button
                  type="button"
                  className="rounded-full border border-brand/30 px-4 py-2 text-sm text-brand"
                  onClick={() => {
                    if (!window.confirm(`Gutschein „${activeCoupon.code}“ löschen?`)) return;
                    void api(`/api/admin/coupons/${activeCoupon.id}`, { method: "DELETE" })
                      .then(() => { setSelected(null); setTick((value) => value + 1); })
                      .catch((caught) => setError(caught instanceof Error ? caught.message : "Löschen fehlgeschlagen."));
                  }}
                >
                  Löschen
                </button>
              </>
            ) : null}
          </div>
        </form>
        {error ? <p className="text-sm text-brand">{error}</p> : null}
        <input value={q} onChange={(event) => { setQ(event.target.value); setPage(1); }} placeholder="Code suchen" className="rounded-xl border border-forest/15 bg-white px-3 py-2" />
        <div className="rounded-2xl border border-forest/10 bg-white shadow-[0_12px_40px_rgba(16,36,28,0.06)]">
          {data?.items.map((coupon) => (
            <button key={coupon.id} type="button" onClick={() => setSelected(coupon.id)} className={`flex w-full flex-wrap items-center justify-between gap-2 border-b border-forest/5 px-4 py-3 text-left text-sm last:border-0 ${selected === coupon.id ? "bg-paper" : ""}`}>
              <span>{coupon.code} · {coupon.type === "PERCENT" ? `${coupon.percentOff} %` : formatEuro(coupon.amountOffCents ?? 0)} · Mindest {formatEuro(coupon.minimumSubtotalCents)}</span>
              <span className="text-mute">{coupon.active ? "Aktiv" : "Inaktiv"} · {coupon._count.redemptions} Einlösungen</span>
            </button>
          ))}
          {data && !data.items.length ? <p className="p-4 text-sm text-mute">Keine Gutscheine.</p> : null}
        </div>
      </div>
      <aside className="rounded-2xl border border-forest/10 bg-white p-4 shadow-[0_12px_40px_rgba(16,36,28,0.06)]">
        <h2 className="font-display text-2xl leading-none">Einlösungen</h2>
        {history.map((entry) => (
          <p key={entry.id} className="mt-3 border-b border-forest/5 pb-2 text-sm">{orderCode(entry.order.publicNumber)} · {formatEuro(entry.discountCents)} · {entry.order.status}<br />{entry.order.customerPhone}</p>
        ))}
        {!selected ? <p className="mt-3 text-sm text-mute">Gutschein auswählen.</p> : null}
      </aside>
    </div>
  );
}
