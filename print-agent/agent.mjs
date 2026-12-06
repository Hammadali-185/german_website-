import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { isPhysicalPrinter, listPrinters, printInvoicePage, spoolerReportsComplete } from "./print-windows.mjs";

const root = process.env.PROGRAMDATA ? path.join(process.env.PROGRAMDATA, "PizzaBlitzPrintAgent") : path.join(process.cwd(), "data");
const configPath = process.env.PB_PRINT_CONFIG || path.join(root, "config.json");
const logPath = path.join(root, "agent.log");

function log(message) {
  const line = `${new Date().toISOString()} ${message}\n`;
  return writeFile(logPath, line, { flag: "a" }).catch(() => undefined);
}

export function nextDelay(failures) {
  return Math.min(15000, 3000 + failures * 2000);
}

async function loadConfig() {
  const raw = await readFile(configPath, "utf8");
  const config = JSON.parse(raw);
  if (!config.apiBase || !config.token) throw new Error("config.json braucht apiBase und token.");
  return { apiBase: String(config.apiBase).replace(/\/$/, ""), token: String(config.token) };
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

async function heartbeat(config, printers) {
  await request(config, `${config.apiBase}/api/print-agent/heartbeat`, {
    method: "POST",
    body: JSON.stringify({ printers }),
  });
}

async function once(config) {
  let printers = [];
  try {
    printers = await listPrinters();
    printers.sort((a, b) => Number(b.preferred && isPhysicalPrinter(b.name)) - Number(a.preferred && isPhysicalPrinter(a.name)));
  } catch (error) {
    await log(`Druckerliste fehlgeschlagen: ${error instanceof Error ? error.message : "unbekannt"}`);
  }
  await heartbeat(config, printers);
  const claim = await request(config, `${config.apiBase}/api/print-agent/jobs/claim`, { method: "POST", body: "{}" });
  const body = await claim.json();
  if (!body.job) return false;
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
  return true;
}

async function main() {
  await mkdir(root, { recursive: true });
  if (process.argv.includes("--once")) {
    const config = await loadConfig();
    const worked = await once(config);
    await log(worked ? "Ein Auftrag verarbeitet." : "Kein Auftrag in der Warteschlange.");
    return;
  }
  let failures = 0;
  for (;;) {
    try {
      const config = await loadConfig();
      const worked = await once(config);
      failures = 0;
      if (!worked) await new Promise((resolve) => setTimeout(resolve, nextDelay(0)));
    } catch (error) {
      failures += 1;
      await log(error instanceof Error ? error.message : "Agentfehler");
      await new Promise((resolve) => setTimeout(resolve, nextDelay(failures)));
    }
  }
}

const entry = process.argv[1]?.replaceAll("\\", "/");
if (entry?.endsWith("/agent.mjs")) {
  main().catch(async (error) => {
    await log(error instanceof Error ? error.message : "Agent beendet.");
    process.exitCode = 1;
  });
}
