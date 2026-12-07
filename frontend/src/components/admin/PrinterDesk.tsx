"use client";

import { api } from "@/lib/api";
import { formatGermanDate } from "@/lib/format";
import { startPolling } from "@/lib/order-sync-client";
import { useEffect, useMemo, useState } from "react";

type Printer = {
  id: string;
  windowsName: string;
  online: boolean;
  physical?: boolean;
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
  connectionState?: "revoked" | "offline" | "online_no_printer" | "online";
  printers: Printer[];
};

type PendingPairing = {
  id: string;
  computerName: string;
  expiresAt: string;
  createdAt: string;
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
  pendingPairings?: PendingPairing[];
};

function stateLabel(agent: Agent) {
  if (agent.revokedAt || agent.connectionState === "revoked") return "Getrennt";
  if (agent.connectionState === "online") return "Verbunden";
  if (agent.connectionState === "online_no_printer") return "Online – kein physischer Drucker erkannt";
  if (agent.connected) return "Verbunden";
  return "Offline";
}

export function PrinterDesk() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pairingCode, setPairingCode] = useState("");
  const [selectedPrinterId, setSelectedPrinterId] = useState("");
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<Overview>("/api/admin/printing")
      .then((next) => {
        if (cancelled) return;
        setData(next);
        const active = next.agents.find((agent) => !agent.revokedAt) ?? next.agents[0];
        if (active) {
          setSelectedAgentId((current) => current || active.id);
          const preferred =
            next.settings.defaultPrinterId &&
            active.printers.some((printer) => printer.id === next.settings.defaultPrinterId)
              ? next.settings.defaultPrinterId
              : active.printers.find((printer) => printer.physical !== false && printer.online)?.id ||
                active.printers[0]?.id ||
                "";
          setSelectedPrinterId((current) => current || preferred || "");
        }
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "Druckerstatus konnte nicht geladen werden.");
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  useEffect(() => startPolling({ intervalMs: 10000, hiddenIntervalMs: 20000, onTick: async () => setTick((value) => value + 1) }), []);

  const agents = data?.agents ?? [];
  const activeAgent = agents.find((agent) => agent.id === selectedAgentId) ?? agents.find((agent) => !agent.revokedAt) ?? null;
  const physicalPrinters = useMemo(
    () => (activeAgent?.printers ?? []).filter((printer) => printer.physical !== false),
    [activeAgent],
  );
  const savedId = data?.settings.defaultPrinterId ?? null;
  const savedPrinter = agents.flatMap((agent) => agent.printers).find((printer) => printer.id === savedId) ?? null;

  async function approvePairing() {
    setBusy(true);
    setError("");
    try {
      const result = await api<{ computerName: string }>("/api/admin/printing/pairing/approve", {
        method: "POST",
        body: JSON.stringify({ pairingCode }),
      });
      setNotice(`Computer „${result.computerName}“ freigegeben. Die App speichert die Verbindung automatisch.`);
      setPairingCode("");
      setTick((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Kopplung fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  }

  async function savePrinter() {
    if (!selectedPrinterId) {
      setError("Bitte einen Drucker auswählen.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/printing/settings", {
        method: "PATCH",
        body: JSON.stringify({ defaultPrinterId: selectedPrinterId, autoPrint: true }),
      });
      setNotice("Drucker gespeichert. Neue Bestellungen werden automatisch gedruckt.");
      setTick((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Speichern fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  }

  async function testPrint() {
    const printerId = selectedPrinterId || savedId;
    if (!printerId) {
      setError("Bitte zuerst einen Drucker speichern.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/printing/test", { method: "POST", body: JSON.stringify({ printerId }) });
      setNotice("Testseite liegt in der Warteschlange. Gesendet bedeutet noch nicht, dass Papier herauskam.");
      setTick((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Testseite fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect(agentId: string) {
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/printing/agents/${agentId}/revoke`, { method: "POST", body: "{}" });
      setNotice("Computer getrennt. Installieren Sie die App erneut oder koppeln Sie neu.");
      setSelectedAgentId("");
      setSelectedPrinterId("");
      setTick((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Trennen fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      {error ? <p className="rounded-2xl border border-brand/20 bg-white p-4 text-sm text-brand">{error}</p> : null}
      {notice ? <p className="rounded-2xl border border-forest/10 bg-white p-4 text-sm">{notice}</p> : null}

      <section className="rounded-2xl border border-forest/10 bg-white p-5 shadow-[0_12px_40px_rgba(16,36,28,0.06)]">
        <p className="text-[11px] uppercase tracking-[0.16em] text-mute">Druckerverbindung</p>
        <h1 className="mt-1 font-display text-3xl leading-none">Drucker verbinden</h1>
        <p className="mt-3 max-w-2xl text-sm text-mute">
          Installieren Sie „Pizza Blitz Drucker“ auf dem Kassen-PC. Die App zeigt einen kurzen Code. Geben Sie den Code hier ein –
          ohne Token, ohne PowerShell.
        </p>

        <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto]">
          <label className="grid gap-1 text-sm">
            Kopplungscode aus der App
            <input
              className="rounded-lg border border-forest/15 px-3 py-2 font-mono tracking-[0.2em]"
              value={pairingCode}
              onChange={(event) => setPairingCode(event.target.value.toUpperCase())}
              placeholder="ABCD-EFGH"
              maxLength={20}
              disabled={busy}
            />
          </label>
          <button
            type="button"
            className="self-end rounded-full bg-forest px-5 py-2.5 text-sm text-cream disabled:opacity-60"
            disabled={busy || pairingCode.trim().length < 6}
            onClick={() => void approvePairing()}
          >
            Computer freigeben
          </button>
        </div>

        {(data?.pendingPairings?.length ?? 0) > 0 ? (
          <ul className="mt-4 space-y-2 text-sm">
            {data!.pendingPairings!.map((pending) => (
              <li key={pending.id} className="rounded-xl border border-forest/10 bg-paper px-3 py-2">
                Wartet: <strong>{pending.computerName}</strong> · gültig bis {formatGermanDate(pending.expiresAt)}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="rounded-2xl border border-forest/10 bg-white p-5">
        <h2 className="font-medium">Verbundene Computer</h2>
        {!agents.length ? (
          <p className="mt-3 text-sm text-mute">Noch kein Computer gekoppelt. Installieren Sie die App und geben Sie den Code oben ein.</p>
        ) : (
          <div className="mt-4 grid gap-3">
            {agents.map((agent) => (
              <button
                key={agent.id}
                type="button"
                onClick={() => {
                  setSelectedAgentId(agent.id);
                  const next =
                    (savedId && agent.printers.some((printer) => printer.id === savedId) && savedId) ||
                    agent.printers.find((printer) => printer.physical !== false && printer.online)?.id ||
                    agent.printers[0]?.id ||
                    "";
                  setSelectedPrinterId(next);
                }}
                className={`rounded-xl border p-4 text-left ${selectedAgentId === agent.id ? "border-forest bg-paper" : "border-forest/10"}`}
              >
                <p className="font-medium">{agent.name}</p>
                <p className="text-sm">{stateLabel(agent)}</p>
                <p className="text-xs text-mute">Zuletzt gesehen: {formatGermanDate(agent.lastSeenAt)}</p>
              </button>
            ))}
          </div>
        )}

        {activeAgent ? (
          <div className="mt-5 grid gap-4 border-t border-forest/10 pt-5">
            <p className="text-sm">
              Computer: <strong>{activeAgent.name}</strong>
              <span className="text-mute"> · {stateLabel(activeAgent)}</span>
            </p>

            {physicalPrinters.length === 0 ? (
              <p className="text-sm text-mute">
                {activeAgent.connected
                  ? "Online, aber kein physischer Drucker erkannt. Bitte Drucker in Windows installieren und die App kurz warten lassen."
                  : "Computer offline. Prüfen Sie, ob die Pizza-Blitz-Drucker-App auf dem Kassen-PC läuft."}
              </p>
            ) : (
              <label className="grid gap-1 text-sm">
                Drucker auswählen
                <select
                  className="rounded-lg border border-forest/15 px-3 py-2"
                  value={selectedPrinterId}
                  onChange={(event) => setSelectedPrinterId(event.target.value)}
                  disabled={busy}
                >
                  <option value="">Bitte wählen</option>
                  {physicalPrinters.map((printer) => (
                    <option key={printer.id} value={printer.id}>
                      {printer.windowsName}
                      {printer.isDefault || printer.id === savedId ? " · gespeichert" : ""}
                      {printer.online ? "" : " · offline"}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {savedPrinter ? (
              <p className="text-sm text-mute">
                Gespeicherter Drucker: <strong>{savedPrinter.windowsName}</strong>
                {data?.autoPrint ? " · Automatischer Druck an" : " · Automatischer Druck aus"}
              </p>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="rounded-full bg-forest px-4 py-2 text-sm text-cream disabled:opacity-60"
                disabled={busy || !selectedPrinterId}
                onClick={() => void savePrinter()}
              >
                Drucker speichern
              </button>
              <button
                type="button"
                className="rounded-full border border-forest/20 px-4 py-2 text-sm disabled:opacity-60"
                disabled={busy || !(selectedPrinterId || savedId)}
                onClick={() => void testPrint()}
              >
                Testdruck
              </button>
              <button
                type="button"
                className="rounded-full border border-brand/30 px-4 py-2 text-sm text-brand disabled:opacity-60"
                disabled={busy || Boolean(activeAgent.revokedAt)}
                onClick={() => void disconnect(activeAgent.id)}
              >
                Computer trennen
              </button>
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(data?.autoPrint)}
                disabled={busy}
                onChange={(event) => {
                  setBusy(true);
                  api("/api/admin/printing/settings", {
                    method: "PATCH",
                    body: JSON.stringify({ autoPrint: event.target.checked }),
                  })
                    .then(() => {
                      setNotice(event.target.checked ? "Automatischer Druck eingeschaltet." : "Automatischer Druck ausgeschaltet.");
                      setTick((value) => value + 1);
                    })
                    .catch((caught) => setError(caught instanceof Error ? caught.message : "Speichern fehlgeschlagen."))
                    .finally(() => setBusy(false));
                }}
              />
              Nach dem Speichern einer Bestellung automatisch drucken
            </label>
          </div>
        ) : null}
      </section>

      <section className="grid gap-3 sm:grid-cols-4">
        {[
          ["Warteschlange", data?.counts.PENDING ?? 0],
          ["Wird gedruckt", data?.counts.PROCESSING ?? 0],
          ["Gesendet", data?.counts.SUBMITTED ?? 0],
          ["Fehlgeschlagen", data?.counts.FAILED ?? 0],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-2xl border border-forest/10 bg-white p-4">
            <p className="text-xs text-mute">{label}</p>
            <p className="text-2xl font-semibold">{value}</p>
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
                <td>
                  {job.attempts}/{job.maxAttempts}
                </td>
                <td className="max-w-[220px]">{job.lastError}</td>
                <td className="pr-3 text-right">
                  {job.status === "FAILED" || job.status === "SUBMITTED" ? (
                    <button
                      className="underline"
                      type="button"
                      onClick={() =>
                        api(`/api/admin/printing/jobs/${job.id}/retry`, { method: "POST", body: "{}" })
                          .then(() => setTick((value) => value + 1))
                          .catch((caught) => setError(caught instanceof Error ? caught.message : "Wiederholen fehlgeschlagen."))
                      }
                    >
                      Erneut versuchen
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
            {data && data.jobs.length === 0 ? (
              <tr>
                <td className="px-3 py-6 text-mute" colSpan={6}>
                  Keine Druckaufträge.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        <p className="px-3 py-3 text-xs text-mute">{data?.note}</p>
      </section>
    </div>
  );
}
