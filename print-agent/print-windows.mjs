import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

function quote(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

async function powershell(script, timeout = 20000) {
  const { stdout } = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
    windowsHide: true,
    timeout,
    maxBuffer: 1024 * 1024,
  });
  return stdout.trim();
}

function jsonRows(raw) {
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
}

/** Get-Printer states that mean the device cannot take a receipt right now. */
const OFFLINE_STATES = new Set([
  "Offline", "Error", "PaperJam", "PaperOut", "PaperProblem", "NotAvailable", "DoorOpen",
  "UserInterventionRequired", "PendingDeletion", "Paused", "ServerUnknown", "OutOfMemory",
]);

export async function listPrinters() {
  const raw = await powershell(
    "@(Get-Printer | Select-Object Name, DriverName, PortName, Default, @{n='Status';e={$_.PrinterStatus.ToString()}}) | ConvertTo-Json -Compress",
  );
  return jsonRows(raw)
    .map((row) => {
      const status = String(row.Status ?? "");
      return {
        name: String(row.Name ?? "").trim(),
        online: !OFFLINE_STATES.has(status),
        preferred: row.Default === true,
        status,
        driver: String(row.DriverName ?? ""),
        port: String(row.PortName ?? ""),
      };
    })
    .filter((row) => row.name);
}

/**
 * What Windows can see of receipt hardware: USB printer ports and USB/printer-class devices.
 * Used to tell the owner "the Vretti is plugged in but has no Windows printer yet".
 */
export async function inspectHardware() {
  const raw = await powershell(
    [
      "$ports = @(Get-PrinterPort | Where-Object { $_.Name -like 'USB*' } | Select-Object -ExpandProperty Name)",
      "$used = @(Get-Printer | Select-Object -ExpandProperty PortName)",
      "$devices = @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { ($_.Class -eq 'Printer' -or ($_.Class -eq 'USB' -and $_.FriendlyName -match 'print|drucker|POS|receipt|V330|Vretti')) -and $_.FriendlyName -notmatch 'Root Print Queue|Print to PDF|XPS|OneNote|Fax' } | Select-Object -ExpandProperty FriendlyName | Sort-Object -Unique)",
      "[pscustomobject]@{ usbPorts = $ports; freeUsbPorts = @($ports | Where-Object { $used -notcontains $_ }); devices = $devices } | ConvertTo-Json -Compress",
    ].join("; "),
  );
  const parsed = raw ? JSON.parse(raw) : {};
  const list = (value) => (Array.isArray(value) ? value : value ? [value] : []).map(String);
  return { usbPorts: list(parsed.usbPorts), freeUsbPorts: list(parsed.freeUsbPorts), devices: list(parsed.devices) };
}

const RAW_PRINTER_TYPE = `
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class PbRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DocInfo { public string pDocName; public string pOutputFile; public string pDatatype; }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr handle);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern int StartDocPrinter(IntPtr handle, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DocInfo info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr handle, byte[] data, int count, out int written);
  public static int Send(string printer, string document, byte[] data) {
    IntPtr handle;
    if (!OpenPrinter(printer, out handle, IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error());
    try {
      int job = StartDocPrinter(handle, 1, new DocInfo { pDocName = document, pDatatype = "RAW" });
      if (job == 0) throw new Win32Exception(Marshal.GetLastWin32Error());
      try {
        if (!StartPagePrinter(handle)) throw new Win32Exception(Marshal.GetLastWin32Error());
        int written;
        if (!WritePrinter(handle, data, data.Length, out written) || written != data.Length) throw new Win32Exception(Marshal.GetLastWin32Error());
        EndPagePrinter(handle);
      } finally { EndDocPrinter(handle); }
      return job;
    } finally { ClosePrinter(handle); }
  }
}
`;

/**
 * Send raw ESC/POS bytes through the Windows spooler (datatype RAW). Works with the Vretti driver
 * or the built-in "Generic / Text Only" driver on the printer's USB, LAN or COM port.
 * Returns the Windows job id. Acceptance by the spooler is not proof that paper came out.
 */
export async function sendRaw(printerName, bytes, documentName) {
  const file = path.join(tmpdir(), `pb-raw-${process.pid}-${Date.now()}.bin`);
  await writeFile(file, bytes);
  try {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      `if (-not ('PbRawPrinter' -as [type])) { Add-Type -TypeDefinition ${quote(RAW_PRINTER_TYPE)} }`,
      `$bytes = [System.IO.File]::ReadAllBytes(${quote(file)})`,
      `[PbRawPrinter]::Send(${quote(printerName)}, ${quote(documentName)}, $bytes)`,
    ].join("; ");
    const out = await powershell(script, 30000);
    const jobId = Number.parseInt(out.split(/\s+/).pop() ?? "", 10);
    return Number.isFinite(jobId) ? jobId : null;
  } catch (error) {
    const detail = error instanceof Error ? String(error.stderr || error.message) : String(error);
    throw new Error(`Windows hat den Bon nicht angenommen: ${detail.replace(/\s+/g, " ").slice(0, 200)}`);
  } finally {
    await rm(file, { force: true }).catch(() => undefined);
  }
}

/**
 * Watch a spooler job briefly. "left-queue" means Windows finished sending the bytes to the port.
 * A job stuck with an error (printer off, cable out, paper out) stays in the Windows queue and
 * prints when the printer comes back, so it must not be sent again.
 */
export async function watchSpoolerJob(printerName, jobId, timeoutMs = 10000) {
  if (!jobId) return { state: "unknown" };
  const deadline = Date.now() + timeoutMs;
  let lastStatus = "";
  while (Date.now() < deadline) {
    const raw = await powershell(
      `$j = Get-PrintJob -PrinterName ${quote(printerName)} -ID ${Number(jobId)} -ErrorAction SilentlyContinue; if ($j) { [string]$j.JobStatus } else { 'GONE' }`,
    ).catch(() => "");
    if (raw === "GONE") return { state: "left-queue" };
    lastStatus = raw;
    if (/error|offline|paperout|blocked|usersintervention|userintervention/i.test(raw)) return { state: "error", status: raw };
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return { state: "queued", status: lastStatus };
}

/**
 * Create a Windows printer for an ESC/POS receipt printer with the built-in "Generic / Text Only"
 * driver (raw pass-through). Needs administrator rights, so Windows shows one UAC prompt.
 * USB: uses the first USB port that no printer uses yet. LAN: creates a TCP/IP port for the IP.
 */
export async function setupThermalPrinter({ name = "Vretti V330M", ip = "" } = {}) {
  const safeName = String(name).replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 60) || "Vretti V330M";
  const safeIp = String(ip).trim();
  if (safeIp && !/^\d{1,3}(\.\d{1,3}){3}$/.test(safeIp)) throw new Error("Bitte eine gültige IP-Adresse eingeben, z. B. 192.168.1.87.");
  const stamp = `${process.pid}-${Date.now()}`;
  const scriptFile = path.join(tmpdir(), `pb-setup-${stamp}.ps1`);
  const resultFile = path.join(tmpdir(), `pb-setup-${stamp}.json`);
  const script = `
$ErrorActionPreference = 'Stop'
$name = ${quote(safeName)}
$ip = ${quote(safeIp)}
$driver = 'Generic / Text Only'
try {
  if (-not (Get-PrinterDriver -Name $driver -ErrorAction SilentlyContinue)) { Add-PrinterDriver -Name $driver }
  $existing = Get-Printer -Name $name -ErrorAction SilentlyContinue
  if ($ip) {
    $port = "IP_$ip"
    if (-not (Get-PrinterPort -Name $port -ErrorAction SilentlyContinue)) { Add-PrinterPort -Name $port -PrinterHostAddress $ip }
  } elseif ($existing -and $existing.PortName -like 'USB*') {
    $port = $existing.PortName
  } else {
    $used = @(Get-Printer | Select-Object -ExpandProperty PortName)
    $port = Get-PrinterPort | Where-Object { $_.Name -like 'USB*' -and $used -notcontains $_.Name } | Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty Name
    if (-not $port) { throw 'Kein freier USB-Druckeranschluss. Drucker einschalten, USB-Kabel einstecken, 10 Sekunden warten und erneut versuchen.' }
  }
  if ($existing) { Set-Printer -Name $name -DriverName $driver -PortName $port } else { Add-Printer -Name $name -DriverName $driver -PortName $port }
  @{ ok = $true; name = $name; port = $port } | ConvertTo-Json -Compress | Set-Content -Path ${quote(resultFile)} -Encoding UTF8
} catch {
  @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress | Set-Content -Path ${quote(resultFile)} -Encoding UTF8
}
`;
  await writeFile(scriptFile, `\uFEFF${script}`, "utf8");
  try {
    await powershell(
      `Start-Process -FilePath powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',${quote(scriptFile)})`,
      120000,
    ).catch((error) => {
      throw new Error(/canceled|abgebrochen|1223/i.test(String(error?.stderr || error?.message)) ? "Die Windows-Freigabe (UAC) wurde abgebrochen." : String(error?.stderr || error?.message).slice(0, 200));
    });
    const result = JSON.parse((await readFile(resultFile, "utf8")).replace(/^\uFEFF/, ""));
    if (!result.ok) throw new Error(result.error || "Einrichtung fehlgeschlagen.");
    return { name: result.name, port: result.port };
  } finally {
    await rm(scriptFile, { force: true }).catch(() => undefined);
    await rm(resultFile, { force: true }).catch(() => undefined);
  }
}

export function isPhysicalPrinter(name) {
  return !/microsoft print to pdf|xps document writer|onenote|fax|adobe pdf|cutepdf|pdf24|foxit/i.test(name);
}

/**
 * Submit a PDF through the Windows printer driver.
 * Thermal jobs omit a forced A4 paper size so the POS driver keeps its roll default.
 * We do not send raw ESC/POS unless a later model-specific path is added after inspecting the device.
 */
export async function printPdf(file, printerName, options = {}) {
  const imported = await import("pdf-to-printer");
  const print = imported.print ?? imported.default?.print;
  if (typeof print !== "function") throw new Error("pdf-to-printer konnte nicht geladen werden.");
  const paper = options.paper === "A4" || options.paper === "ROLL_58" || options.paper === "ROLL_80" ? options.paper : "ROLL_80";
  const printOptions = {
    printer: printerName,
    silent: true,
    printDialog: false,
  };
  if (paper === "A4") {
    printOptions.paperSize = "A4";
  }
  // SumatraPDF exiting means Windows accepted the file. It does not mean paper came out.
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("PRINT_TIMEOUT")), 25000);
  });
  try {
    await Promise.race([print(file, printOptions), timeout]);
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

/** Render a print page with Edge, then hand the PDF to the Windows printer driver. */
export async function printInvoicePage(pageUrl, printerName, pdfPath, options = {}) {
  const edge = edgePath();
  if (!edge) throw new Error("Microsoft Edge wurde nicht gefunden. Die Seite wird nicht umgewandelt.");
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
  if (header.subarray(0, 5).toString() !== "%PDF-") throw new Error("Die Druckseite ergab kein PDF.");
  console.error(`print-pdf-bytes=${header.length} paper=${options.paper || "ROLL_80"}`);
  await printPdf(pdfPath, printerName, options);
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
