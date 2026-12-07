import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { isPhysicalPrinter, listPrinters, printInvoicePage, spoolerReportsComplete } from "./print-windows.mjs";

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
    body: JSON.stringify({ printers }),
  });
}

export async function runOnce(config, { log = appendLog } = {}) {
  let printers = [];
  try {
    printers = await discoverPrinters();
  } catch (error) {
    await log(`Druckerliste fehlgeschlagen: ${error instanceof Error ? error.message : "unbekannt"}`);
  }
  await heartbeat(config, printers);
  const claim = await request(config, `${config.apiBase}/api/print-agent/jobs/claim`, { method: "POST", body: "{}" });
  const body = await claim.json();
  if (!body.job) return { worked: false, printers, waiting: body.waiting ?? "EMPTY" };
  const job = body.job;
  const file = path.join(tmpdir(), job.documentName || `pb-${job.id}.pdf`);
  try {
    const printerName = job.printerName || printers.find((printer) => printer.online && isPhysicalPrinter(printer.name))?.name;
    if (!printerName) throw new Error("Kein Druckername im Auftrag.");
    const pageUrl = `${config.apiBase}${job.pagePath}`;
    await printInvoicePage(pageUrl, printerName, file);
    let outcome = "SUBMITTED";
    try {
      if (await spoolerReportsComplete(printerName, job.documentName)) outcome = "SPOOLER_COMPLETED";
    } catch {
      outcome = "SUBMITTED";
    }
    await request(config, `${config.apiBase}/api/print-agent/jobs/${job.id}/result`, {
      method: "POST",
      body: JSON.stringify({ claimToken: job.claimToken, outcome }),
    });
    await log(`Auftrag ${job.id} ${outcome}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Drucken fehlgeschlagen.";
    await request(config, `${config.apiBase}/api/print-agent/jobs/${job.id}/result`, {
      method: "POST",
      body: JSON.stringify({ claimToken: job.claimToken, outcome: "FAILED", error: message.slice(0, 300) }),
    }).catch(() => undefined);
    await log(`Auftrag ${job.id} fehlgeschlagen: ${message}`);
  } finally {
    await rm(file, { force: true }).catch(() => undefined);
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
        onStatus?.({ ok: false, error: message });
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
