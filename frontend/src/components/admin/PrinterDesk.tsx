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
  paper?: "A4" | "ROLL_80" | "ROLL_58";
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
  invoice: { id: string; number: string } | null;
  printer: { windowsName: string } | null;
};

type Overview = {
  autoPrint: boolean;
  paper?: "ROLL_80" | "ROLL_58" | "A4";
  printerModel?: string;
  printerModels?: Array<{ id: string; label: string; mode: string }>;
  settings: { defaultPrinterId: string | null; paper?: string; receiptHeader?: string };
  agents: Agent[];
  jobs: Job[];
  counts: Record<string, number>;
  note: string;
  pendingPairings?: PendingPairing[];
};

type BusyAction = "" | "load" | "pair" | "savePrinter" | "test" | "model" | "paper" | "auto" | "disconnect" | "retry" | "header";

function paperLabel(paper: string | null | undefined) {
  if (paper === "ROLL_58") return "58 mm Bon";
  if (paper === "A4") return "A4";
  return "80 mm Bon";
}

function stateLabel(agent: Agent) {
  if (agent.revokedAt || agent.connectionState === "revoked") return "Getrennt";
  if (agent.connectionState === "online") return "Verbunden";
  if (agent.connectionState === "online_no_printer") return "Online – Bondrucker noch nicht in Windows eingerichtet";
  if (agent.connected) return "Verbunden";
  return "Offline";
}

function messageFromError(caught: unknown, fallback: string) {
  if (!(caught instanceof Error) || !caught.message.trim()) return fallback;
  const text = caught.message.trim();
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(text)) {
    return "Keine Verbindung zum Server. Prüfen Sie Internet und laden Sie die Seite neu.";
  }
  if (/aborted|timeout/i.test(text)) {
    return "Die Anfrage hat zu lange gedauert. Bitte erneut versuchen.";
  }
  return text;
}

function normalizePairingCode(raw: string) {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}

function formatPairingInput(raw: string) {
  const compact = normalizePairingCode(raw);
  if (compact.length <= 4) return compact;
  return `${compact.slice(0, 4)}-${compact.slice(4)}`;
}

export function PrinterDesk() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pairingCode, setPairingCode] = useState("");
  const [selectedPrinterId, setSelectedPrinterId] = useState("");
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [paperWidth, setPaperWidth] = useState<"ROLL_80" | "ROLL_58">("ROLL_80");
  const [printerModel, setPrinterModel] = useState("VRETTI_V330M");
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState<BusyAction>("");
  const [retryJobId, setRetryJobId] = useState("");
  // null = not being edited, so the 10 s refresh never overwrites what the owner is typing.
  const [headerDraft, setHeaderDraft] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  function showError(message: string) {
    setNotice("");
    setError(message);
  }

  function showNotice(message: string) {
    setError("");
    setNotice(message);
  }

  function clearBanners() {
    setError("");
    setNotice("");
  }

  useEffect(() => {
    let cancelled = false;
    // Never lock buttons on background refresh — that made PC clicks feel dead.
    const initialLoad = !data;
    if (initialLoad) setBusy((current) => current || "load");
    api<Overview>("/api/admin/printing")
      .then((next) => {
        if (cancelled) return;
        setData(next);
        setLoadFailed((wasFailed) => {
          if (wasFailed) setError("");
          return false;
        });
        const nextPaper = next.paper === "ROLL_58" || next.settings?.paper === "ROLL_58" ? "ROLL_58" : "ROLL_80";
        setPaperWidth(nextPaper);
        setPrinterModel(next.printerModel || "VRETTI_V330M");
        const live = next.agents.filter((agent) => !agent.revokedAt && agent.connected);
        const withPos = live.find((agent) =>
          agent.printers.some((printer) => printer.physical !== false && /POS-80|Vretti|V330/i.test(printer.windowsName) && printer.online),
        );
        const active = withPos ?? live.find((agent) => agent.connectionState === "online") ?? live[0];
        if (active) {
          setSelectedAgentId(active.id);
          const preferred =
            next.settings.defaultPrinterId &&
            active.printers.some((printer) => printer.id === next.settings.defaultPrinterId)
              ? next.settings.defaultPrinterId
              : active.printers.find((printer) => printer.physical !== false && /POS-80|Vretti|V330/i.test(printer.windowsName) && printer.online)?.id ||
                active.printers.find((printer) => printer.physical !== false && printer.online)?.id ||
                active.printers.find((printer) => printer.physical !== false)?.id ||
                "";
          setSelectedPrinterId(preferred || "");
        } else {
          setSelectedAgentId("");
          setSelectedPrinterId("");
        }
      })
      .catch((caught) => {
        if (cancelled) return;
        setLoadFailed(true);
        showError(messageFromError(caught, "Druckerstatus konnte nicht geladen werden."));
      })
      .finally(() => {
        if (!cancelled) setBusy((current) => (current === "load" ? "" : current));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tick drives refresh; data only gates initial busy
  }, [tick]);

  useEffect(() => startPolling({ intervalMs: 10000, hiddenIntervalMs: 20000, onTick: async () => setTick((value) => value + 1) }), []);

  // Owner only needs the PC that is online now. Offline / old pairings stay hidden.
  const liveAgents = (data?.agents ?? []).filter((agent) => !agent.revokedAt && agent.connected);
  const activeAgent =
    liveAgents.find((agent) => agent.id === selectedAgentId) ??
    liveAgents.find((agent) => agent.connectionState === "online") ??
    liveAgents[0] ??
    null;
  const physicalPrinters = useMemo(() => {
    const all = (activeAgent?.printers ?? []).filter((printer) => printer.physical !== false);
    const thermal = all.filter((printer) => /POS|Vretti|V330|thermal|receipt|bon|generic\s*\/?\s*text/i.test(printer.windowsName));
    // Prefer the kitchen POS queue; hide office printers (Brother, AnyDesk, …) when a POS printer exists.
    return (thermal.length ? thermal : all).slice().sort((a, b) => {
      const score = (name: string) => (/POS-80/i.test(name) ? 0 : /Vretti|V330/i.test(name) ? 1 : 2);
      return score(a.windowsName) - score(b.windowsName) || a.windowsName.localeCompare(b.windowsName);
    });
  }, [activeAgent]);
  const savedId = data?.settings.defaultPrinterId ?? null;
  const savedPrinter =
    liveAgents.flatMap((agent) => agent.printers).find((printer) => printer.id === savedId) ?? null;
  const selectedPrinter = physicalPrinters.find((printer) => printer.id === selectedPrinterId) ?? null;
  // "load" must not disable controls (polling used to freeze every click).
  const locked = Boolean(busy) && busy !== "load";

  function printerNames(agent: Agent) {
    const names = agent.printers
      .filter((printer) => printer.physical !== false)
      .map((printer) => printer.windowsName + (printer.online ? "" : " (offline)"));
    return names.length ? names.join(", ") : "Noch kein Bondrucker gemeldet";
  }

  function preferPrinterId(agent: Agent) {
    return (
      (savedId && agent.printers.some((printer) => printer.id === savedId) && savedId) ||
      agent.printers.find((printer) => printer.physical !== false && /POS-80|Vretti|V330/i.test(printer.windowsName) && printer.online)?.id ||
      agent.printers.find((printer) => printer.physical !== false && printer.online)?.id ||
      agent.printers.find((printer) => printer.physical !== false)?.id ||
      ""
    );
  }

  async function approvePairing() {
    const formatted = formatPairingInput(pairingCode);
    const compact = normalizePairingCode(pairingCode);
    if (compact.length < 8) {
      showError("Bitte den vollständigen Code aus der App eingeben (z. B. ABCD-EFGH).");
      return;
    }
    setBusy("pair");
    clearBanners();
    try {
      const result = await api<{ computerName: string }>("/api/admin/printing/pairing/approve", {
        method: "POST",
        body: JSON.stringify({ pairingCode: formatted }),
      });
      showNotice(`Computer „${result.computerName}“ freigegeben. Die App speichert die Verbindung automatisch.`);
      setPairingCode("");
      setTick((value) => value + 1);
    } catch (caught) {
      showError(messageFromError(caught, "Kopplung fehlgeschlagen. Prüfen Sie den Code und die Gültigkeit in der App."));
    } finally {
      setBusy("");
    }
  }

  async function savePrinter() {
    if (!activeAgent) {
      showError("Kein Computer verbunden. Geben Sie zuerst den Kopplungscode aus der App ein.");
      return;
    }
    if (!activeAgent.connected) {
      showError(`„${activeAgent.name}“ ist offline. Starten Sie die App „Pizza Blitz Drucker“ auf dem Kassen-PC.`);
      return;
    }
    if (!selectedPrinterId || !selectedPrinter) {
      showError("Bitte einen Drucker des verbundenen Computers auswählen.");
      return;
    }
    if (!selectedPrinter.online) {
      showError(
        `„${selectedPrinter.windowsName}“ ist offline. Prüfen Sie Strom und Kabel, dann in der App „Drucker aktualisieren“.`,
      );
      return;
    }
    setBusy("savePrinter");
    clearBanners();
    try {
      await api("/api/admin/printing/settings", {
        method: "PATCH",
        body: JSON.stringify({ defaultPrinterId: selectedPrinterId, autoPrint: true, paper: paperWidth }),
      });
      showNotice("Thermodrucker gespeichert. Neue Bestellungen drucken den POS-Bon automatisch.");
      setTick((value) => value + 1);
    } catch (caught) {
      showError(messageFromError(caught, "Drucker konnte nicht gespeichert werden."));
    } finally {
      setBusy("");
    }
  }

  async function testPrint() {
    const printerId = selectedPrinterId || savedId;
    if (!printerId) {
      showError("Bitte zuerst einen Drucker speichern.");
      return;
    }
    if (activeAgent && !activeAgent.connected) {
      showError(`„${activeAgent.name}“ ist offline. Starten Sie die App, sonst bleibt der Test in der Warteschlange.`);
      return;
    }
    const target = selectedPrinter ?? savedPrinter;
    if (target && !target.online) {
      showError(`„${target.windowsName}“ ist offline. Testdruck erst nach Online-Status in Windows möglich.`);
      return;
    }
    setBusy("test");
    clearBanners();
    try {
      await api("/api/admin/printing/test", { method: "POST", body: JSON.stringify({ printerId }) });
      showNotice("Testbon liegt in der Warteschlange. „Gesendet“ bedeutet noch nicht, dass Papier herauskam – prüfen Sie den Drucker.");
      setTick((value) => value + 1);
    } catch (caught) {
      showError(messageFromError(caught, "Testdruck fehlgeschlagen."));
    } finally {
      setBusy("");
    }
  }

  async function savePrinterModel(next: string) {
    const previous = printerModel;
    if (!next) {
      showError("Bitte ein Druckermodell wählen.");
      return;
    }
    setPrinterModel(next);
    setBusy("model");
    clearBanners();
    try {
      await api("/api/admin/printing/settings", {
        method: "PATCH",
        body: JSON.stringify(next === "VRETTI_V330M" ? { printerModel: next, paper: "ROLL_80" } : { printerModel: next }),
      });
      if (next === "VRETTI_V330M") setPaperWidth("ROLL_80");
      showNotice("Druckermodell gespeichert.");
      setTick((value) => value + 1);
    } catch (caught) {
      setPrinterModel(previous);
      showError(messageFromError(caught, "Druckermodell konnte nicht gespeichert werden."));
    } finally {
      setBusy("");
    }
  }

  async function savePaperWidth(next: "ROLL_80" | "ROLL_58") {
    const previous = paperWidth;
    setPaperWidth(next);
    setBusy("paper");
    clearBanners();
    try {
      await api("/api/admin/printing/settings", {
        method: "PATCH",
        body: JSON.stringify({ paper: next }),
      });
      showNotice(next === "ROLL_58" ? "Bonbreite 58 mm gespeichert." : "Bonbreite 80 mm gespeichert.");
      setTick((value) => value + 1);
    } catch (caught) {
      setPaperWidth(previous);
      showError(messageFromError(caught, "Papierbreite konnte nicht gespeichert werden."));
    } finally {
      setBusy("");
    }
  }

  async function saveReceiptHeader() {
    const value = (headerDraft ?? data?.settings.receiptHeader ?? "").trim();
    if (value.length > 80) {
      showError("Die Bon-Kopfzeile darf höchstens 80 Zeichen haben.");
      return;
    }
    setBusy("header");
    clearBanners();
    try {
      await api("/api/admin/printing/settings", { method: "PATCH", body: JSON.stringify({ receiptHeader: value }) });
      setHeaderDraft(null);
      showNotice(value ? `Bon-Kopfzeile gespeichert: „${value}“.` : "Bon-Kopfzeile entfernt. Der Bon zeigt wieder den Anzeigenamen aus Rechnungen.");
      setTick((tickValue) => tickValue + 1);
    } catch (caught) {
      showError(messageFromError(caught, "Bon-Kopfzeile konnte nicht gespeichert werden."));
    } finally {
      setBusy("");
    }
  }

  async function saveAutoPrint(next: boolean) {
    setBusy("auto");
    clearBanners();
    try {
      await api("/api/admin/printing/settings", {
        method: "PATCH",
        body: JSON.stringify({ autoPrint: next }),
      });
      showNotice(next ? "Automatischer Druck eingeschaltet." : "Automatischer Druck ausgeschaltet.");
      setTick((value) => value + 1);
    } catch (caught) {
      showError(messageFromError(caught, "Automatischer Druck konnte nicht geändert werden."));
    } finally {
      setBusy("");
    }
  }

  async function disconnect(agentId: string) {
    const name = liveAgents.find((agent) => agent.id === agentId)?.name ?? "diesen Computer";
    if (!window.confirm(`„${name}“ wirklich trennen? Die Drucker-App muss danach neu gekoppelt werden.`)) return;
    setBusy("disconnect");
    clearBanners();
    try {
      await api(`/api/admin/printing/agents/${agentId}/revoke`, { method: "POST", body: "{}" });
      showNotice("Computer getrennt. Installieren Sie die App erneut oder koppeln Sie neu.");
      setSelectedAgentId("");
      setSelectedPrinterId("");
      setTick((value) => value + 1);
    } catch (caught) {
      showError(messageFromError(caught, "Trennen fehlgeschlagen."));
    } finally {
      setBusy("");
    }
  }

  function selectAgent(agent: Agent) {
    setSelectedAgentId(agent.id);
    clearBanners();
    setSelectedPrinterId(preferPrinterId(agent));
    if (agent.connectionState === "online_no_printer") {
      showError(
        `„${agent.name}“ ist online, meldet aber noch keinen Bondrucker. In der App „Erneut suchen“, dann hier die Seite neu laden.`,
      );
      return;
    }
    showNotice(`Computer „${agent.name}“ ausgewählt. Unten POS-80 wählen und „Drucker speichern“ tippen.`);
    window.requestAnimationFrame(() => {
      document.getElementById("printer-save-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  async function retryJob(jobId: string) {
    setBusy("retry");
    setRetryJobId(jobId);
    clearBanners();
    try {
      await api(`/api/admin/printing/jobs/${jobId}/retry`, { method: "POST", body: "{}" });
      showNotice("Druckauftrag erneut in die Warteschlange gelegt.");
      setTick((value) => value + 1);
    } catch (caught) {
      showError(messageFromError(caught, "Wiederholen fehlgeschlagen."));
    } finally {
      setBusy("");
      setRetryJobId("");
    }
  }

  return (
    <div className="grid gap-4">
      {error ? (
        <div className="rounded-2xl border border-brand/20 bg-white p-4 text-sm text-brand" role="alert">
          <p>{error}</p>
          {loadFailed ? (
            <button
              type="button"
              className="mt-2 underline"
              disabled={locked}
              onClick={() => {
                clearBanners();
                setTick((value) => value + 1);
              }}
            >
              Erneut laden
            </button>
          ) : null}
        </div>
      ) : null}
      {notice ? (
        <p className="rounded-2xl border border-forest/10 bg-white p-4 text-sm" role="status">
          {notice}
        </p>
      ) : null}

      {!data && !loadFailed ? (
        <p className="rounded-2xl border border-forest/10 bg-white p-4 text-sm text-mute">Druckerstatus wird geladen…</p>
      ) : null}

      <section className="rounded-2xl border border-forest/10 bg-white p-5 shadow-[0_12px_40px_rgba(16,36,28,0.06)]">
        <p className="text-[11px] uppercase tracking-[0.16em] text-mute">Druckerverbindung</p>
        <h1 className="mt-1 font-display text-3xl leading-none">Drucker verbinden</h1>
        <p className="mt-3 max-w-2xl text-sm text-mute">
          Installieren Sie „Pizza Blitz Drucker“ auf dem Kassen-PC und wählen Sie den Thermodrucker (80 mm POS-Bon). Die A4-Rechnung
          unter Rechnungen bleibt unverändert. Die App zeigt einen kurzen Code – ohne Token, ohne PowerShell.
        </p>

        <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto]">
          <label className="grid gap-1 text-sm">
            Kopplungscode aus der App
            <input
              className="rounded-lg border border-forest/15 px-3 py-2 font-mono tracking-[0.2em]"
              value={pairingCode}
              onChange={(event) => {
                setPairingCode(formatPairingInput(event.target.value));
                if (error) setError("");
              }}
              placeholder="ABCD-EFGH"
              maxLength={9}
              disabled={locked}
              aria-invalid={Boolean(error && busy !== "pair" && pairingCode.length > 0 && normalizePairingCode(pairingCode).length < 8)}
            />
          </label>
          <button
            type="button"
            className="self-end rounded-full bg-forest px-5 py-2.5 text-sm text-cream disabled:opacity-60"
            disabled={locked || normalizePairingCode(pairingCode).length < 8}
            onClick={() => void approvePairing()}
          >
            {busy === "pair" ? "Wird freigegeben…" : "Computer freigeben"}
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
        <h2 className="font-medium">Verbundener Computer</h2>
        <p className="mt-1 text-sm text-mute">Nur online PCs. POS-80 wählen und speichern — kein Klick auf den PC-Namen nötig.</p>

        {!liveAgents.length ? (
          <p className="mt-3 rounded-xl border border-brand/20 bg-paper p-3 text-sm">
            Kein Computer online. App „Pizza Blitz Drucker“ auf dem Kassen-PC starten und ca. 20 Sekunden warten, dann diese Seite
            neu laden.
          </p>
        ) : liveAgents.length > 1 ? (
          <div className="mt-4 grid gap-3">
            {liveAgents.map((agent) => (
              <button
                key={agent.id}
                type="button"
                onClick={() => selectAgent(agent)}
                className={`rounded-xl border p-4 text-left ${
                  activeAgent?.id === agent.id ? "border-forest bg-paper" : "border-forest/10"
                }`}
              >
                <p className="font-medium">{agent.name}</p>
                <p className="text-sm">{stateLabel(agent)}</p>
                <p className="mt-1 text-sm">
                  Drucker: <strong>{printerNames(agent)}</strong>
                </p>
                <p className="text-xs text-mute">Zuletzt gesehen: {formatGermanDate(agent.lastSeenAt)}</p>
              </button>
            ))}
          </div>
        ) : activeAgent ? (
          <div className="mt-4 rounded-xl border border-forest bg-paper p-4">
            <p className="font-medium">{activeAgent.name}</p>
            <p className="text-sm">{stateLabel(activeAgent)}</p>
            <p className="mt-1 text-sm">
              Drucker: <strong>{printerNames(activeAgent)}</strong>
            </p>
          </div>
        ) : null}

        {activeAgent ? (
          <div id="printer-save-panel" className="mt-5 grid gap-4 border-t border-forest/10 pt-5">
            <p className="text-sm font-medium">
              Schritt: Thermodrucker wählen → „Drucker speichern“
            </p>
            <p className="text-sm text-mute">
              PC: <strong>{activeAgent.name}</strong> · {stateLabel(activeAgent)}
            </p>

            <label className="grid gap-1 text-sm">
              Druckermodell
              <select
                className="rounded-lg border border-forest/15 px-3 py-2"
                value={printerModel}
                onChange={(event) => void savePrinterModel(event.target.value)}
                disabled={locked}
              >
                {(data?.printerModels ?? [{ id: "VRETTI_V330M", label: "Vretti V330M (80 mm, ESC/POS)", mode: "ESCPOS" }]).map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label}
                  </option>
                ))}
              </select>
              <span className="text-xs text-mute">
                {busy === "model"
                  ? "Modell wird gespeichert…"
                  : "ESC/POS-Modelle bekommen den Bon direkt als Druckerbefehle (schnell, mit Umlauten und Abschnitt). „Windows-Treiber“ nur für Drucker ohne ESC/POS."}
              </span>
            </label>

            {physicalPrinters.length === 0 ? (
              <div className="rounded-xl border border-brand/20 bg-paper p-3 text-sm">
                {activeAgent.connected ? (
                  <>
                    <p className="font-medium">Der PC ist verbunden, aber Windows hat noch keinen Bondrucker.</p>
                    <ol className="mt-2 list-decimal space-y-1 pl-5 text-mute">
                      <li>Vretti V330M einschalten und per USB-Kabel (oder LAN) mit dem Kassen-PC verbinden.</li>
                      <li>
                        In der App „Pizza Blitz Drucker“ auf <strong>Per USB einrichten</strong> klicken (bzw. IP eingeben → Per LAN
                        einrichten) und die Windows-Frage mit „Ja“ bestätigen.
                      </li>
                      <li>
                        In der App <strong>Testdruck (lokal)</strong> drücken. Danach erscheint der Drucker hier innerhalb von ca. 20
                        Sekunden.
                      </li>
                    </ol>
                  </>
                ) : (
                  <p className="text-mute">
                    Computer offline. Prüfen Sie, ob die App „Pizza Blitz Drucker“ auf dem Kassen-PC läuft und Internet hat.
                  </p>
                )}
              </div>
            ) : (
              <label className="grid gap-1 text-sm">
                Thermodrucker auswählen
                <select
                  className="rounded-lg border border-forest/15 px-3 py-2"
                  value={selectedPrinterId}
                  onChange={(event) => {
                    setSelectedPrinterId(event.target.value);
                    if (error) setError("");
                  }}
                  disabled={locked}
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

            <label className="grid gap-1 text-sm">
              Bonbreite
              <select
                className="rounded-lg border border-forest/15 px-3 py-2"
                value={paperWidth}
                onChange={(event) => void savePaperWidth(event.target.value as "ROLL_80" | "ROLL_58")}
                disabled={locked}
              >
                <option value="ROLL_80">80 mm (Standard)</option>
                <option value="ROLL_58">58 mm (nur wenn der Drucker das verlangt)</option>
              </select>
              {busy === "paper" ? <span className="text-xs text-mute">Bonbreite wird gespeichert…</span> : null}
            </label>

            <div className="grid gap-1 text-sm">
              <label htmlFor="receipt-header">Name oben auf dem Bon</label>
              <div className="flex flex-wrap gap-2">
                <input
                  id="receipt-header"
                  className="min-w-0 flex-1 rounded-lg border border-forest/15 px-3 py-2"
                  value={headerDraft ?? data?.settings.receiptHeader ?? ""}
                  onChange={(event) => setHeaderDraft(event.target.value)}
                  placeholder="z. B. Pizzablitz Östringen Heimservice"
                  maxLength={80}
                  disabled={locked}
                />
                <button
                  type="button"
                  className="rounded-full border border-forest/20 px-4 py-2 text-sm disabled:opacity-60"
                  disabled={locked || headerDraft === null}
                  onClick={() => void saveReceiptHeader()}
                >
                  {busy === "header" ? "Wird gespeichert…" : "Speichern"}
                </button>
              </div>
              <span className="text-xs text-mute">
                Nur für den Bon. Leer lassen = Anzeigename aus Rechnungen. A4-Rechnung und Impressum bleiben unverändert.
              </span>
            </div>

            {savedPrinter ? (
              <p className="text-sm text-mute">
                Gespeicherter Thermodrucker: <strong>{savedPrinter.windowsName}</strong>
                {" · "}
                {paperLabel(paperWidth)}
                {data?.autoPrint ? " · Automatischer Bondruck an" : " · Automatischer Bondruck aus"}
              </p>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="rounded-full bg-forest px-4 py-2 text-sm text-cream disabled:opacity-60"
                disabled={locked || !selectedPrinterId}
                onClick={() => void savePrinter()}
              >
                {busy === "savePrinter" ? "Wird gespeichert…" : "Drucker speichern"}
              </button>
              <button
                type="button"
                className="rounded-full border border-forest/20 px-4 py-2 text-sm disabled:opacity-60"
                disabled={locked || !(selectedPrinterId || savedId)}
                onClick={() => void testPrint()}
              >
                {busy === "test" ? "Testdruck…" : "Testdruck"}
              </button>
              <button
                type="button"
                className="rounded-full border border-brand/30 px-4 py-2 text-sm text-brand disabled:opacity-60"
                disabled={locked || Boolean(activeAgent.revokedAt)}
                onClick={() => void disconnect(activeAgent.id)}
              >
                {busy === "disconnect" ? "Wird getrennt…" : "Computer trennen"}
              </button>
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(data?.autoPrint)}
                disabled={locked}
                onChange={(event) => void saveAutoPrint(event.target.checked)}
              />
              {busy === "auto"
                ? "Automatischer Druck wird geändert…"
                : "Nach dem Speichern einer Bestellung den POS-Bon automatisch drucken"}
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
              <th className="px-3 py-3">Beleg</th>
              <th>Format</th>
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
                <td className="px-3 py-3">{job.invoice?.number ?? "Testbon"}</td>
                <td>{paperLabel(job.paper)}</td>
                <td>
                  {job.statusLabel}
                  <br />
                  <span className="text-xs text-mute">{job.connectionLabel}</span>
                </td>
                <td>{job.printer?.windowsName ?? "Noch keiner"}</td>
                <td>
                  {job.attempts}/{job.maxAttempts}
                </td>
                <td className="max-w-[220px] text-brand">{job.lastError}</td>
                <td className="pr-3 text-right">
                  {job.status === "FAILED" || job.status === "SUBMITTED" ? (
                    <button
                      className="underline disabled:opacity-60"
                      type="button"
                      disabled={locked}
                      onClick={() => void retryJob(job.id)}
                    >
                      {busy === "retry" && retryJobId === job.id ? "Wird gestartet…" : "Erneut versuchen"}
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
            {data && data.jobs.length === 0 ? (
              <tr>
                <td className="px-3 py-6 text-mute" colSpan={7}>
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
