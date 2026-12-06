"use client";

import { api } from "@/lib/api";
import { formatGermanDate } from "@/lib/format";
import { startPolling } from "@/lib/order-sync-client";
import { useEffect, useState } from "react";

type Printer = {
  id: string;
  windowsName: string;
  online: boolean;
  isDefault: boolean;
  connectionLabel: string;
  lastSeenAt: string | null;
};

type Agent = {
  id: string;
  name: string;
  tokenPrefix: string;
  revokedAt: string | null;
  lastSeenAt: string | null;
  connected: boolean;
  printers: Printer[];
};

type Job = {
  id: string;
  status: string;
  statusLabel: string;
  connectionLabel: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
  submittedAt: string | null;
  printedAt: string | null;
  invoice: { id: string; number: string } | null;
  printer: { windowsName: string } | null;
};

type Overview = {
  autoPrint: boolean;
  settings: { defaultPrinterId: string | null };
  agents: Agent[];
  jobs: Job[];
  counts: Record<string, number>;
  note: string;
};

export function PrinterDesk() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [token, setToken] = useState("");
  const [name, setName] = useState("Kasse");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api<Overview>("/api/admin/printing")
      .then((next) => {
        if (!cancelled) setData(next);
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "Druckerstatus konnte nicht geladen werden.");
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  useEffect(() => startPolling({ intervalMs: 20000, hiddenIntervalMs: 20000, onTick: async () => setTick((value) => value + 1) }), []);

  async function save(patch: { autoPrint?: boolean; defaultPrinterId?: string | null }) {
    await api("/api/admin/printing/settings", { method: "PATCH", body: JSON.stringify(patch) });
    setTick((value) => value + 1);
  }

  const printers = data?.agents.flatMap((agent) => agent.printers.map((printer) => ({ ...printer, agentName: agent.name }))) ?? [];

  return (
    <div className="grid gap-4">
      {error ? <p className="rounded-2xl border border-brand/20 bg-white p-4 text-sm text-brand">{error}</p> : null}
      {notice ? <p className="rounded-2xl border border-forest/10 bg-white p-4 text-sm">{notice}</p> : null}
      <p className="text-sm text-mute">{data?.note}</p>
      <div className="grid gap-3 sm:grid-cols-4">
        {[
          ["Warteschlange", data?.counts.PENDING ?? 0],
          ["Wird gedruckt", data?.counts.PROCESSING ?? 0],
          ["Druckauftrag gesendet", data?.counts.SUBMITTED ?? 0],
          ["Druck fehlgeschlagen", data?.counts.FAILED ?? 0],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-2xl border border-forest/10 bg-white p-4">
            <p className="text-xs text-mute">{label}</p>
            <p className="text-2xl font-semibold">{value}</p>
          </div>
        ))}
      </div>
      <section className="grid gap-3 rounded-2xl border border-forest/10 bg-white p-4">
        <h2 className="font-medium">Automatischer Rechnungsdruck</h2>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={Boolean(data?.autoPrint)}
            onChange={(event) => save({ autoPrint: event.target.checked }).catch((caught) => setError(caught instanceof Error ? caught.message : "Speichern fehlgeschlagen."))}
          />
          Nach dem Speichern einer Bestellung automatisch drucken
        </label>
        <label className="grid gap-1 text-sm">
          Standarddrucker
          <select
            className="rounded-lg border border-forest/15 px-3 py-2"
            value={data?.settings.defaultPrinterId ?? ""}
            onChange={(event) => save({ defaultPrinterId: event.target.value || null }).catch((caught) => setError(caught instanceof Error ? caught.message : "Speichern fehlgeschlagen."))}
          >
            <option value="">Keiner ausgewählt</option>
            {printers.map((printer) => (
              <option key={printer.id} value={printer.id}>
                {printer.windowsName} · {printer.connectionLabel}
              </option>
            ))}
          </select>
        </label>
      </section>
      <section className="grid gap-3 rounded-2xl border border-forest/10 bg-white p-4">
        <h2 className="font-medium">Windows-Druckagent</h2>
        <div className="flex flex-wrap gap-2">
          <input className="rounded-lg border border-forest/15 px-3 py-2 text-sm" value={name} onChange={(event) => setName(event.target.value)} aria-label="Name des Kassencomputers" />
          <button
            className="rounded-full bg-forest px-4 py-2 text-sm text-white"
            type="button"
            onClick={() =>
              api<{ token: string }>("/api/admin/printing/agents", { method: "POST", body: JSON.stringify({ name }) })
                .then((created) => {
                  setToken(created.token);
                  setNotice("Der Token wird nur einmal angezeigt. Speichern Sie ihn im Druckagenten.");
                  setTick((value) => value + 1);
                })
                .catch((caught) => setError(caught instanceof Error ? caught.message : "Agent konnte nicht angelegt werden."))
            }
          >
            Computer registrieren
          </button>
        </div>
        {token ? <p className="break-all rounded-lg bg-paper p-3 font-mono text-xs">{token}</p> : null}
        {data?.agents.map((agent) => (
          <div key={agent.id} className="rounded-xl border border-forest/10 p-3 text-sm">
            <p className="font-medium">{agent.name}</p>
            <p>{agent.revokedAt ? "Widerrufen" : agent.connected ? "Verbunden" : "Drucker nicht verbunden"}</p>
            <p className="text-mute">Zuletzt gesehen {formatGermanDate(agent.lastSeenAt)} · Token {agent.tokenPrefix}…</p>
            <ul className="mt-2 grid gap-2">
              {agent.printers.map((printer) => (
                <li key={printer.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {printer.windowsName} · {printer.connectionLabel}
                    {printer.isDefault ? " · Standard" : ""}
                  </span>
                  <button
                    className="underline"
                    type="button"
                    onClick={() =>
                      api("/api/admin/printing/test", { method: "POST", body: JSON.stringify({ printerId: printer.id }) })
                        .then(() => {
                          setNotice("Testseite liegt in der Warteschlange. Gesendet ist noch nicht gedruckt.");
                          setTick((value) => value + 1);
                        })
                        .catch((caught) => setError(caught instanceof Error ? caught.message : "Testseite fehlgeschlagen."))
                    }
                  >
                    Testseite
                  </button>
                </li>
              ))}
              {agent.printers.length === 0 ? <li className="text-mute">Noch keine Drucker gemeldet.</li> : null}
            </ul>
            <div className="mt-2 flex gap-3">
              <button
                className="underline"
                type="button"
                onClick={() =>
                  api<{ token: string }>(`/api/admin/printing/agents/${agent.id}/rotate`, { method: "POST", body: "{}" })
                    .then((next) => {
                      setToken(next.token);
                      setNotice("Neuer Token. Der alte Token funktioniert sofort nicht mehr.");
                    })
                    .catch((caught) => setError(caught instanceof Error ? caught.message : "Tokenwechsel fehlgeschlagen."))
                }
              >
                Token erneuern
              </button>
              <button
                className="underline"
                type="button"
                onClick={() =>
                  api(`/api/admin/printing/agents/${agent.id}/revoke`, { method: "POST", body: "{}" })
                    .then(() => setTick((value) => value + 1))
                    .catch((caught) => setError(caught instanceof Error ? caught.message : "Widerruf fehlgeschlagen."))
                }
              >
                Widerrufen
              </button>
            </div>
          </div>
        ))}
      </section>
      <section className="overflow-x-auto rounded-2xl border border-forest/10 bg-white">
        <table className="min-w-[760px] w-full text-left text-sm">
          <thead className="border-b border-forest/10 text-mute">
            <tr>
              <th className="px-3 py-3">Rechnung</th>
              <th>Status</th>
              <th>Drucker</th>
              <th>Versuche</th>
              <th>Fehler</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {data?.jobs.map((job) => (
              <tr key={job.id} className="border-b border-forest/5">
                <td className="px-3 py-3">{job.invoice?.number ?? "Testseite"}</td>
                <td>
                  {job.statusLabel}
                  <br />
                  <span className="text-xs text-mute">{job.connectionLabel}</span>
                </td>
                <td>{job.printer?.windowsName ?? "Noch keiner"}</td>
                <td>{job.attempts}/{job.maxAttempts}</td>
                <td className="max-w-[220px]">{job.lastError}</td>
                <td className="pr-3 text-right">
                  {job.status === "FAILED" || job.status === "SUBMITTED" ? (
                    <button className="underline" type="button" onClick={() => api(`/api/admin/printing/jobs/${job.id}/retry`, { method: "POST", body: "{}" }).then(() => setTick((value) => value + 1)).catch((caught) => setError(caught instanceof Error ? caught.message : "Wiederholen fehlgeschlagen."))}>
                      Erneut versuchen
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
            {data && data.jobs.length === 0 ? <tr><td className="px-3 py-6 text-mute" colSpan={6}>Keine Druckaufträge.</td></tr> : null}
          </tbody>
        </table>
      </section>
    </div>
  );
}
