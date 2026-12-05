"use client";

import { api } from "@/lib/api";
import { formatEuro } from "@/lib/format";
import { useEffect, useMemo, useState } from "react";

type Row = {
  id: string;
  sku: string;
  name: string;
  image: string | null;
  categoryId: string;
  categoryName: string;
  originalCents: number;
  priceCents: number;
  discountPercent: number | null;
  activePercent: number;
  status: "none" | "active" | "scheduled" | "expired";
  startsAt: string | null;
  endsAt: string | null;
};
type Payload = {
  items: Row[];
  total: number;
  page: number;
  pageSize: number;
  summary: { products: number; active: number; scheduled: number; expired: number; none: number };
  categories: { id: string; name: string }[];
  presets: number[];
};
type Preview = { count: number; missing: number; percent: number | null; samples: { id: string; name: string; originalCents: number; priceCents: number; percent: number | null }[] };

const statusLabel = { none: "Kein Rabatt", active: "Aktiv", scheduled: "Geplant", expired: "Abgelaufen" };

export function DiscountDesk() {
  const [q, setQ] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [status, setStatus] = useState("");
  const [percentFilter, setPercentFilter] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Payload | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [allMatching, setAllMatching] = useState(false);
  const [percent, setPercent] = useState(15);
  const [custom, setCustom] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<{ title: string; body: Preview; request: Record<string, unknown> } | null>(null);
  const [tick, setTick] = useState(0);

  const filters = useMemo(() => ({ q, categoryId, status, percent: percentFilter ? Number(percentFilter) : null }), [q, categoryId, status, percentFilter]);

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (q.trim()) params.set("q", q.trim());
    if (categoryId) params.set("categoryId", categoryId);
    if (status) params.set("status", status);
    if (percentFilter) params.set("percent", percentFilter);
    let cancelled = false;
    api<Payload>(`/api/admin/discounts?${params}`)
      .then((next) => { if (!cancelled) setData(next); })
      .catch((caught) => { if (!cancelled) setError(caught instanceof Error ? caught.message : "Rabatte konnten nicht geladen werden."); });
    return () => { cancelled = true; };
  }, [q, categoryId, status, percentFilter, page, tick]);

  const chosenPercent = custom.trim() ? Number(custom.replace(",", ".")) : percent;
  const selectedCount = allMatching ? data?.total ?? 0 : selected.length;
  const pageIds = data?.items.map((item) => item.id) ?? [];
  const pageSelected = allMatching || (pageIds.length > 0 && pageIds.every((id) => selected.includes(id)));

  function toggle(id: string) {
    setAllMatching(false);
    setSelected((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));
  }

  function requestFor(scope: "selected" | "matching" | "category" | "all", nextPercent: number | null) {
    return {
      percent: nextPercent,
      startsAt: startsAt ? new Date(startsAt).toISOString() : null,
      endsAt: endsAt ? new Date(endsAt).toISOString() : null,
      all: scope === "all",
      matching: scope === "matching",
      categoryId: scope === "category" ? categoryId : undefined,
      productIds: scope === "selected" ? selected : undefined,
      filters: scope === "matching" ? filters : undefined,
    };
  }

  async function ask(scope: "selected" | "matching" | "category" | "all", remove = false) {
    setError("");
    const nextPercent = remove ? null : chosenPercent;
    if (!remove && (!Number.isInteger(nextPercent) || (nextPercent ?? 0) <= 0 || (nextPercent ?? 0) >= 100)) {
      setError("Bitte einen Rabatt zwischen 1 % und 99 % wählen.");
      return;
    }
    if (scope === "selected" && !selected.length) {
      setError("Bitte mindestens ein Produkt auswählen.");
      return;
    }
    if (scope === "category" && !categoryId) {
      setError("Bitte zuerst eine Kategorie filtern.");
      return;
    }
    const request = requestFor(scope, nextPercent);
    try {
      const body = await api<Preview>("/api/admin/discounts/preview", { method: "POST", body: JSON.stringify(request) });
      setPending({
        title: remove ? "Rabatt entfernen" : `${nextPercent} % Rabatt anwenden`,
        body,
        request,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Vorschau fehlgeschlagen.");
    }
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-4">
      {error ? <p className="rounded-2xl border border-brand/20 bg-white p-4 text-sm text-brand">{error}</p> : null}
      {notice ? <p className="rounded-2xl border border-forest/10 bg-white p-4 text-sm">{notice}</p> : null}
      <div className="grid gap-3 sm:grid-cols-5">
        {[
          ["Produkte", data?.summary.products ?? 0],
          ["Aktive Rabatte", data?.summary.active ?? 0],
          ["Ohne Rabatt", data?.summary.none ?? 0],
          ["Geplant", data?.summary.scheduled ?? 0],
          ["Abgelaufen", data?.summary.expired ?? 0],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-2xl border border-forest/10 bg-white p-4">
            <p className="text-xs text-mute">{label}</p>
            <p className="font-display text-2xl">{value}</p>
          </div>
        ))}
      </div>
      <div className="rounded-2xl border border-forest/10 bg-white p-4">
        <p className="text-sm font-medium">{selectedCount} Produkte ausgewählt</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {(data?.presets ?? [5, 10, 15, 20, 25, 30, 40, 50]).map((value) => (
            <button key={value} type="button" className={`rounded-full px-3 py-1 text-sm ${percent === value && !custom ? "bg-forest text-white" : "border border-forest/15"}`} onClick={() => { setPercent(value); setCustom(""); }}>{value}%</button>
          ))}
          <input className="w-24 rounded-full border border-forest/15 px-3 py-1 text-sm" inputMode="numeric" placeholder="Eigener %" value={custom} onChange={(event) => setCustom(event.target.value)} />
          <input className="rounded-xl border border-forest/15 px-3 py-1 text-sm" type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} aria-label="Start" />
          <input className="rounded-xl border border-forest/15 px-3 py-1 text-sm" type="datetime-local" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} aria-label="Ende" />
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          <button type="button" className="rounded-full bg-forest px-3 py-2 text-white" onClick={() => ask(allMatching ? "matching" : "selected")}>Auf Auswahl anwenden</button>
          <button type="button" className="rounded-full border border-forest/15 px-3 py-2" onClick={() => ask("category")}>Auf Kategorie anwenden</button>
          <button type="button" className="rounded-full border border-forest/15 px-3 py-2" onClick={() => ask("all")}>Auf alle Produkte anwenden</button>
          <button type="button" className="rounded-full border border-brand/30 px-3 py-2 text-brand" onClick={() => ask(allMatching ? "matching" : "selected", true)}>Auswahl aufheben</button>
          <button type="button" className="rounded-full border border-brand/30 px-3 py-2 text-brand" onClick={() => ask("category", true)}>Kategorie aufheben</button>
          <button type="button" className="rounded-full border border-brand/30 px-3 py-2 text-brand" onClick={() => ask("all", true)}>Alle aufheben</button>
        </div>
      </div>
      <div className="grid gap-2 rounded-2xl border border-forest/10 bg-white p-4 md:grid-cols-4">
        <input className="rounded-xl border border-forest/15 px-3 py-2 text-sm" placeholder="Produktname" value={q} onChange={(event) => { setPage(1); setAllMatching(false); setQ(event.target.value); }} />
        <select className="rounded-xl border border-forest/15 px-3 py-2 text-sm" value={categoryId} onChange={(event) => { setPage(1); setAllMatching(false); setCategoryId(event.target.value); }}>
          <option value="">Alle Kategorien</option>
          {data?.categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select>
        <select className="rounded-xl border border-forest/15 px-3 py-2 text-sm" value={status} onChange={(event) => { setPage(1); setAllMatching(false); setStatus(event.target.value); }}>
          <option value="">Alle Status</option>
          <option value="active">Aktive Rabatte</option>
          <option value="none">Ohne Rabatt</option>
          <option value="scheduled">Geplant</option>
          <option value="expired">Abgelaufen</option>
        </select>
        <select className="rounded-xl border border-forest/15 px-3 py-2 text-sm" value={percentFilter} onChange={(event) => { setPage(1); setAllMatching(false); setPercentFilter(event.target.value); }}>
          <option value="">Jeder Prozentsatz</option>
          {(data?.presets ?? []).map((value) => <option key={value} value={value}>{value}%</option>)}
        </select>
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        <button type="button" className="underline" onClick={() => setSelected((current) => [...new Set([...current, ...pageIds])])}>Seite auswählen</button>
        <button type="button" className="underline" onClick={() => setAllMatching(true)}>Alle passenden auswählen</button>
        <button type="button" className="underline" onClick={() => { setStatus("active"); setPage(1); setAllMatching(true); }}>Nur rabattierte</button>
        <button type="button" className="underline" onClick={() => { setStatus("none"); setPage(1); setAllMatching(true); }}>Nur ohne Rabatt</button>
        <button type="button" className="underline" onClick={() => { setSelected([]); setAllMatching(false); }}>Auswahl leeren</button>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-forest/10 bg-white">
        <table className="min-w-[860px] w-full text-left text-sm">
          <thead className="border-b border-forest/10 text-mute">
            <tr>
              <th className="px-3 py-3">
                <input
                  type="checkbox"
                  checked={pageSelected}
                  onChange={() => {
                    if (pageSelected) {
                      setAllMatching(false);
                      setSelected((current) => current.filter((id) => !pageIds.includes(id)));
                    } else {
                      setSelected((current) => [...new Set([...current, ...pageIds])]);
                    }
                  }}
                  aria-label="Seite auswählen"
                />
              </th>
              <th>Produkt</th>
              <th>Kategorie</th>
              <th>Original</th>
              <th>Rabatt</th>
              <th>Neuer Preis</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {data?.items.map((item) => (
              <tr key={item.id} className="border-b border-forest/5">
                <td className="px-3 py-3"><input type="checkbox" checked={allMatching || selected.includes(item.id)} onChange={() => toggle(item.id)} aria-label={item.name} /></td>
                <td className="py-3">
                  <span className="flex items-center gap-3">
                    {item.image ? <img src={item.image} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <span className="h-10 w-10 rounded-lg bg-forest/5" />}
                    <span>{item.name}<br /><span className="text-mute">Nr. {item.sku}</span></span>
                  </span>
                </td>
                <td>{item.categoryName}</td>
                <td>{formatEuro(item.originalCents)}</td>
                <td>{item.discountPercent ? `${item.discountPercent} %` : "—"}</td>
                <td>{item.activePercent ? formatEuro(item.priceCents) : formatEuro(item.originalCents)}</td>
                <td>{statusLabel[item.status]}</td>
              </tr>
            ))}
            {data && data.items.length === 0 ? <tr><td className="px-3 py-6 text-mute" colSpan={7}>Keine Produkte für diese Auswahl.</td></tr> : null}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3 text-sm">
        <button className="rounded-full border border-forest/15 px-3 py-1" type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Zurück</button>
        <span>Seite {page} von {pages}</span>
        <button className="rounded-full border border-forest/15 px-3 py-1" type="button" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Weiter</button>
      </div>
      {pending ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-forest/40 p-4">
          <div className="max-h-[80vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-5">
            <h2 className="font-display text-2xl">{pending.title}</h2>
            <p className="mt-2 text-sm">{pending.body.count} Produkte sind betroffen.{pending.body.missing ? ` ${pending.body.missing} ausgewählte Produkte wurden nicht gefunden.` : ""}</p>
            <ul className="mt-3 space-y-2 text-sm">
              {pending.body.samples.map((sample) => (
                <li key={sample.id} className="flex justify-between gap-3 border-b border-forest/5 py-1">
                  <span>{sample.name}</span>
                  <span>{formatEuro(sample.originalCents)} → {formatEuro(sample.priceCents)}{sample.percent ? ` · ${sample.percent} %` : ""}</span>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className="rounded-full bg-forest px-4 py-2 text-sm text-white"
                onClick={() => {
                  api<{ updated: number; failed: string[] }>("/api/admin/discounts/apply", { method: "POST", body: JSON.stringify(pending.request) })
                    .then((result) => {
                      setNotice(`${result.updated} Produkte gespeichert.${result.failed.length ? ` Nicht gefunden: ${result.failed.length}.` : ""}`);
                      setPending(null);
                      setTick((value) => value + 1);
                    })
                    .catch((caught) => setError(caught instanceof Error ? caught.message : "Speichern fehlgeschlagen."));
                }}
              >Bestätigen</button>
              <button type="button" className="rounded-full border border-forest/15 px-4 py-2 text-sm" onClick={() => setPending(null)}>Abbrechen</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
