import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);

function quote(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

async function powershell(script) {
  const { stdout } = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    windowsHide: true,
    timeout: 20000,
    maxBuffer: 1024 * 1024,
  });
  return stdout.trim();
}

const ONLINE = new Set(["Normal", "Busy", "Printing", "Waiting", "Processing", "WarmingUp", "IOActive", "0", "1"]);

export async function listPrinters() {
  const raw = await powershell("Get-Printer | Select-Object Name, PrinterStatus, Default | ConvertTo-Json -Compress");
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows
    .map((row) => ({
      name: String(row.Name ?? "").trim(),
      online: ONLINE.has(String(row.PrinterStatus ?? "")),
      preferred: row.Default === true,
    }))
    .filter((row) => row.name);
}

export function isPhysicalPrinter(name) {
  return !/microsoft print to pdf|xps document writer|onenote|fax|adobe pdf|cutepdf|pdf24|foxit/i.test(name);
}

export async function printPdf(file, printerName) {
  const imported = await import("pdf-to-printer");
  const print = imported.print ?? imported.default?.print;
  if (typeof print !== "function") throw new Error("pdf-to-printer konnte nicht geladen werden.");
  // SumatraPDF exiting means Windows accepted the file. It does not mean paper came out.
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("PRINT_TIMEOUT")), 25000);
  });
  try {
    await Promise.race([
      print(file, {
        printer: printerName,
        silent: true,
        printDialog: false,
        paperSize: "A4",
      }),
      timeout,
    ]);
  } catch (error) {
    if (error instanceof Error && error.message === "PRINT_TIMEOUT") {
      await exec("taskkill.exe", ["/IM", "SumatraPDF.exe", "/F"], { windowsHide: true }).catch(() => undefined);
      throw new Error("Der Drucker hat den Auftrag nicht angenommen. Ein Dialogdrucker kann nicht still drucken.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function edgePath() {
  const candidates = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

/** Print the existing A4 invoice page. Edge applies the site CSS, then Windows receives that PDF. */
export async function printInvoicePage(pageUrl, printerName, pdfPath) {
  const edge = edgePath();
  if (!edge) throw new Error("Microsoft Edge wurde nicht gefunden. Die Rechnung wird nicht umgewandelt.");
  await exec(
    edge,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-pdf-header-footer",
      "--virtual-time-budget=8000",
      `--print-to-pdf=${pdfPath}`,
      pageUrl,
    ],
    {
      windowsHide: true,
      timeout: 30000,
    },
  );
  const header = await readFile(pdfPath);
  if (header.subarray(0, 5).toString() !== "%PDF-") throw new Error("Die Rechnungsseite ergab kein PDF.");
  console.error(`invoice-pdf-bytes=${header.length}`);
  await printPdf(pdfPath, printerName);
}

/** True only when the spooler still lists this document with a completion status. */
export async function spoolerReportsComplete(printerName, documentName) {
  const raw = await powershell(
    `Get-PrintJob -PrinterName ${quote(printerName)} -ErrorAction SilentlyContinue | Select-Object DocumentName, JobStatus | ConvertTo-Json -Compress`,
  );
  if (!raw) return false;
  const parsed = JSON.parse(raw);
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows.some((row) => {
    const name = String(row.DocumentName ?? "");
    const status = String(row.JobStatus ?? "");
    return name.includes(documentName) && /printed|complete/i.test(status);
  });
}
