import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildEscPos } from "./escpos.mjs";
import {
  inspectHardware,
  isPhysicalPrinter,
  listPrinters,
  printInvoicePage,
  sendRaw,
  setupThermalPrinter,
  spoolerReportsComplete,
  watchSpoolerJob,
} from "./print-windows.mjs";

export { inspectHardware, isPhysicalPrinter, setupThermalPrinter };

export function programDataRoot() {
  return process.env.PROGRAMDATA
    ? path.join(process.env.PROGRAMDATA, "PizzaBlitzPrintAgent")
    : path.join(process.cwd(), "data");
}

export function defaultPaths() {
  const root = programDataRoot();
  return {
    root,
    configPath: process.env.PB_PRINT_CONFIG || path.join(root, "config.json"),
    logPath: path.join(root, "agent.log"),
  };
}

export async function appendLog(message, logPath = defaultPaths().logPath) {
  const line = `${new Date().toISOString()} ${message}\n`;
  await mkdir(path.dirname(logPath), { recursive: true }).catch(() => undefined);
  return writeFile(logPath, line, { flag: "a" }).catch(() => undefined);
}

export function nextDelay(failures) {
  return Math.min(15000, 3000 + failures * 2000);
}

export async function loadConfig(configPath = defaultPaths().configPath) {
  const raw = await readFile(configPath, "utf8");
  const config = JSON.parse(raw);
  if (!config.apiBase || !config.token) throw new Error("config.json braucht apiBase und token.");
  return { apiBase: String(config.apiBase).replace(/\/$/, ""), token: String(config.token) };
}

export async function saveConfig( partial, configPath = defaultPaths().configPath) {
  await mkdir(path.dirname(configPath), { recursive: true });
  let current = {};
  try {
    current = JSON.parse(await readFile(configPath, "utf8"));
  } catch {
    current = {};
  }
  const next = {
    apiBase: String(partial.apiBase || current.apiBase || "https://www.xn--pizzblitz-t1a.online").replace(/\/$/, ""),
    token: String(partial.token || current.token || ""),
    computerName: String(partial.computerName || current.computerName || "Restaurant-PC"),
  };
  await writeFile(configPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return next;
}

async function request(config, url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      authorization: `Bearer ${config.token}`,
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...options.headers,
    },
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`HTTP ${response.status} ${text.slice(0, 180)}`);
  }
  return response;
}

export async function discoverPrinters() {
  const printers = await listPrinters();
  printers.sort((a, b) => Number(b.preferred && isPhysicalPrinter(b.name)) - Number(a.preferred && isPhysicalPrinter(a.name)));
  return printers;
}

export async function heartbeat(config, printers) {
  await request(config, `${config.apiBase}/api/print-agent/heartbeat`, {
    method: "POST",
    body: JSON.stringify({
      printers: printers.slice(0, 50).map((printer) => ({ name: printer.name, online: printer.online, preferred: printer.preferred })),
    }),
  });
}

/** Print a test slip straight to a local Windows printer, without the website. Verifies cable, driver and German characters. */
export async function printLocalTest(printerName, { widthChars = 48 } = {}) {
  const rule = "-".repeat(widthChars);
  const receipt = {
    cut: true,
    lines: [
      { text: "Pizza Blitz", align: "center", double: true },
      { text: "Lokaler Testdruck", align: "center" },
      { text: rule },
      { text: `Drucker: ${printerName}`.slice(0, widthChars) },
      { text: `Zeit: ${new Date().toLocaleString("de-DE")}`.slice(0, widthChars) },
      { text: "1234567890".repeat(5).slice(0, widthChars) },
      { text: "Umlaute: Ä Ö Ü ä ö ü ß", tall: true },
      { text: rule },
      { text: "ESC/POS-Verbindung OK", align: "center" },
    ].map((line) => ({ ...line, bold: true })),
  };
  const jobId = await sendRaw(printerName, buildEscPos(receipt), "Pizza Blitz Testdruck");
  return watchSpoolerJob(printerName, jobId, 8000);
}

const PRINTER_SCAN_MS = 15000;
const HEARTBEAT_MS = 15000;
let printerCache = { at: 0, printers: [] };
let lastHeartbeat = 0;

/** Fresh scan for the app window; also makes the next heartbeat send the new list right away. */
export async function rescanPrinters() {
  printerCache = { at: Date.now(), printers: await discoverPrinters() };
  lastHeartbeat = 0;
  return printerCache.printers;
}

async function cachedPrinters(log) {
  if (Date.now() - printerCache.at < PRINTER_SCAN_MS) return printerCache.printers;
  try {
    printerCache = { at: Date.now(), printers: await discoverPrinters() };
  } catch (error) {
    await log(`Druckerliste fehlgeschlagen: ${error instanceof Error ? error.message : "unbekannt"}`);
    printerCache = { at: Date.now(), printers: printerCache.printers };
  }
  return printerCache.printers;
}

/**
 * Report after Windows accepted the bytes. Retried because a lost report would let the server
 * requeue the job after 3 minutes and print the receipt twice.
 */
async function report(config, job, outcome, error) {
  const body = JSON.stringify({ claimToken: job.claimToken, outcome, ...(error ? { error: error.slice(0, 300) } : {}) });
  for (let attempt = 1; ; attempt += 1) {
    try {
      await request(config, `${config.apiBase}/api/print-agent/jobs/${job.id}/result`, { method: "POST", body });
      return;
    } catch (failure) {
      if (attempt >= 5) throw new ReportError(failure instanceof Error ? failure.message : "Status nicht gemeldet");
      await new Promise((resolve) => setTimeout(resolve, attempt * 3000));
    }
  }
}

class ReportError extends Error {}

async function printEscPosJob(config, job, printerName) {
  const response = await request(config, `${config.apiBase}${job.receiptPath}`);
  const receipt = await response.json();
  const jobId = await sendRaw(printerName, buildEscPos(receipt), job.documentName || `pb-${job.id}`);
  const watched = await watchSpoolerJob(printerName, jobId);
  if (watched.state === "left-queue") return { outcome: "SPOOLER_COMPLETED" };
  if (watched.state === "error") {
    return { outcome: "SUBMITTED", error: `Windows meldet „${watched.status}“. Der Bon bleibt in der Windows-Warteschlange und druckt, sobald der Drucker bereit ist.` };
  }
  return { outcome: "SUBMITTED" };
}

async function printPdfJob(config, job, printerName) {
  const file = path.join(tmpdir(), job.documentName || `pb-${job.id}.pdf`);
  try {
    const paper = job.paper === "A4" || job.paper === "ROLL_58" || job.paper === "ROLL_80" ? job.paper : "ROLL_80";
    await printInvoicePage(`${config.apiBase}${job.pagePath}`, printerName, file, { paper });
    let outcome = "SUBMITTED";
    try {
      if (await spoolerReportsComplete(printerName, job.documentName)) outcome = "SPOOLER_COMPLETED";
    } catch {
      outcome = "SUBMITTED";
    }
    return { outcome };
  } finally {
    await rm(file, { force: true }).catch(() => undefined);
  }
}

/** Job ids this PC already handed to Windows. Survives restarts; protects against duplicate delivery. */
function ledgerPath() {
  return path.join(path.dirname(defaultPaths().configPath), "printed-jobs.json");
}

async function readLedger() {
  try {
    const parsed = JSON.parse(await readFile(ledgerPath(), "utf8"));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

async function remember(jobId) {
  const ids = (await readLedger()).filter((id) => id !== jobId);
  ids.push(jobId);
  await mkdir(path.dirname(ledgerPath()), { recursive: true }).catch(() => undefined);
  await writeFile(ledgerPath(), JSON.stringify(ids.slice(-500)), "utf8").catch(() => undefined);
}

export async function runOnce(config, { log = appendLog } = {}) {
  const printers = await cachedPrinters(log);
  if (Date.now() - lastHeartbeat >= HEARTBEAT_MS) {
    await heartbeat(config, printers);
    lastHeartbeat = Date.now();
  }
  const claim = await request(config, `${config.apiBase}/api/print-agent/jobs/claim`, { method: "POST", body: "{}" });
  const body = await claim.json();
  if (!body.job) return { worked: false, printers, waiting: body.waiting ?? "EMPTY" };
  const job = body.job;
  try {
    const printerName = job.printerName || printers.find((printer) => printer.online && isPhysicalPrinter(printer.name))?.name;
    if (!printerName) throw new Error("Kein Druckername im Auftrag.");
    // attempts > 1 means the server re-queued it; an admin "retry" resets attempts and prints again on purpose.
    if (job.attempts > 1 && (await readLedger()).includes(job.id)) {
      await report(config, job, "SUBMITTED", "Bereits an Windows übergeben; nicht erneut gedruckt.");
      await log(`Auftrag ${job.id} war schon gedruckt; Duplikat übersprungen.`);
      return { worked: true, printers };
    }
    const result = job.mode === "ESCPOS" && job.receiptPath
      ? await printEscPosJob(config, job, printerName)
      : await printPdfJob(config, job, printerName);
    await remember(job.id);
    await report(config, job, result.outcome, result.error);
    await log(`Auftrag ${job.id} ${result.outcome}${result.error ? ` (${result.error})` : ""}`);
  } catch (error) {
    // Printed, but the website was unreachable: do not report FAILED, that would print it again.
    if (error instanceof ReportError) {
      await log(`Auftrag ${job.id} gedruckt, Status konnte nicht gemeldet werden: ${error.message}`);
      return { worked: true, printers };
    }
    const message = error instanceof Error ? error.message : "Drucken fehlgeschlagen.";
    await request(config, `${config.apiBase}/api/print-agent/jobs/${job.id}/result`, {
      method: "POST",
      body: JSON.stringify({ claimToken: job.claimToken, outcome: "FAILED", error: message.slice(0, 300) }),
    }).catch(() => undefined);
    await log(`Auftrag ${job.id} fehlgeschlagen: ${message}`);
  }
  return { worked: true, printers };
}

export async function startPairing(apiBase, computerName) {
  const base = String(apiBase).replace(/\/$/, "");
  const response = await fetch(`${base}/api/print-agent/pairing/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ computerName }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

export async function pairingStatus(apiBase, claimToken) {
  const base = String(apiBase).replace(/\/$/, "");
  const response = await fetch(`${base}/api/print-agent/pairing/status`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ claimToken }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

export async function completePairing(apiBase, claimToken) {
  const base = String(apiBase).replace(/\/$/, "");
  const response = await fetch(`${base}/api/print-agent/pairing/complete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ claimToken }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

export function createAgentRunner({ onStatus } = {}) {
  let stopped = false;
  let failures = 0;
  let running = null;

  async function tick() {
    const config = await loadConfig();
    const result = await runOnce(config);
    failures = 0;
    onStatus?.({ ok: true, printers: result.printers, waiting: result.waiting });
    return result.worked;
  }

  async function loop() {
    while (!stopped) {
      try {
        const worked = await tick();
        if (!worked) await new Promise((resolve) => setTimeout(resolve, nextDelay(0)));
      } catch (error) {
        failures += 1;
        const message = error instanceof Error ? error.message : "Agentfehler";
        await appendLog(message);
        onStatus?.({ ok: false, error: message, printers: printerCache.printers });
        await new Promise((resolve) => setTimeout(resolve, nextDelay(failures)));
      }
    }
  }

  return {
    start() {
      if (running) return running;
      stopped = false;
      running = loop().finally(() => {
        running = null;
      });
      return running;
    },
    stop() {
      stopped = true;
    },
    async once() {
      return tick();
    },
  };
}
