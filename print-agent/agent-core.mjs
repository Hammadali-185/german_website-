import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildEscPos, normalizeFontSize } from "./escpos.mjs";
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

export const OPEN_POLL_MS = 3000;
export const CLOSED_POLL_MS = 60_000;
export const HOURS_REFRESH_MS = 60_000;

const WEEKDAY_FROM_SHORT = {
  Sun: "SUNDAY",
  Mon: "MONDAY",
  Tue: "TUESDAY",
  Wed: "WEDNESDAY",
  Thu: "THURSDAY",
  Fri: "FRIDAY",
  Sat: "SATURDAY",
};
const SERVICE_DAYS = new Set([...Object.values(WEEKDAY_FROM_SHORT), "HOLIDAY"]);
const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;

const civilFormatters = new Map();

function zoneOrBerlin(timeZone) {
  const zone = typeof timeZone === "string" && timeZone.trim() ? timeZone.trim() : "Europe/Berlin";
  if (civilFormatters.has(zone)) return zone;
  try {
    civilFormatters.set(zone, new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }));
    return zone;
  } catch {
    return "Europe/Berlin";
  }
}

/** Civil clock in the restaurant timezone. Invalid zones fall back to Europe/Berlin. */
export function civilParts(date, timeZone) {
  const zone = zoneOrBerlin(timeZone);
  if (!civilFormatters.has("Europe/Berlin")) zoneOrBerlin("Europe/Berlin");
  const parts = civilFormatters.get(civilFormatters.has(zone) ? zone : "Europe/Berlin").formatToParts(date);
  const value = (type) => parts.find((part) => part.type === type)?.value ?? "";
  const hour = value("hour") === "24" ? "00" : value("hour");
  const minute = value("minute");
  return {
    year: Number(value("year")),
    month: Number(value("month")),
    day: Number(value("day")),
    hour: Number(hour),
    minute: Number(minute),
    second: Number(value("second")),
    weekday: WEEKDAY_FROM_SHORT[value("weekday")] ?? null,
    time: `${hour}:${minute}`,
  };
}

/** Local clock in the restaurant timezone. Invalid zones fall back to Europe/Berlin. */
export function clockInZone(date, timeZone) {
  const civil = civilParts(date, timeZone);
  return { day: civil.weekday, time: civil.time };
}

/**
 * A usable hours payload. Incomplete or contradictory payloads return null so the
 * caller can keep the last valid schedule.
 */
export function acceptRestaurantHours(payload) {
  if (!payload || typeof payload !== "object") return null;
  if (typeof payload.timezone !== "string" || !payload.timezone.trim()) return null;
  if (typeof payload.holidayMode !== "boolean") return null;
  let timezone = payload.timezone.trim();
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: timezone }).format(0);
  } catch {
    return null;
  }
  if (!Array.isArray(payload.hours) || payload.hours.length === 0) return null;
  const seen = new Set();
  const hours = [];
  for (const row of payload.hours) {
    if (!row || typeof row.day !== "string" || !SERVICE_DAYS.has(row.day) || seen.has(row.day)) return null;
    if (typeof row.opens !== "string" || typeof row.closes !== "string") return null;
    if (!HM.test(row.opens) || !HM.test(row.closes) || row.opens > row.closes) return null;
    seen.add(row.day);
    hours.push({ day: row.day, opens: row.opens, closes: row.closes });
  }
  return { timezone, holidayMode: payload.holidayMode, hours };
}

function offsetMs(utcMs, timeZone) {
  const got = civilParts(new Date(utcMs), timeZone);
  return Date.UTC(got.year, got.month - 1, got.day, got.hour, got.minute, got.second) - utcMs;
}

/** UTC instants whose wall clock is exactly this civil minute. Empty when DST skips it. */
function instantsForCivil(timeZone, year, month, day, hour, minute) {
  const wall = Date.UTC(year, month - 1, day, hour, minute, 0);
  const first = wall - offsetMs(wall, timeZone);
  const second = wall - offsetMs(first, timeZone);
  const matches = [];
  for (const ts of [first, second, first - 3_600_000, first + 3_600_000, second - 3_600_000, second + 3_600_000]) {
    if (!Number.isFinite(ts) || matches.includes(ts)) continue;
    const got = civilParts(new Date(ts), timeZone);
    if (got.year === year && got.month === month && got.day === day && got.hour === hour && got.minute === minute && got.second === 0) {
      matches.push(ts);
    }
  }
  matches.sort((left, right) => left - right);
  return matches;
}

function addCivilMinutes(part, amount) {
  const shifted = new Date(Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute + amount));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

/** Exact minute, or the first real minute after a DST spring-forward gap. */
function boundaryInstants(timeZone, part) {
  const exact = instantsForCivil(timeZone, part.year, part.month, part.day, part.hour, part.minute);
  if (exact.length) return exact;
  let cursor = part;
  for (let step = 0; step < 180; step += 1) {
    cursor = addCivilMinutes(cursor, 1);
    const found = instantsForCivil(timeZone, cursor.year, cursor.month, cursor.day, cursor.hour, cursor.minute);
    if (found.length) return [found[0]];
  }
  return [];
}

function activeRow(schedule, weekday) {
  const day = schedule.holidayMode ? "HOLIDAY" : weekday;
  return schedule.hours.find((hour) => hour.day === day) ?? null;
}

let scheduleChangeCache = { key: "", from: -1, at: null };

/**
 * Next instant the open/closed state flips. The closing minute itself stays open,
 * matching the website. DST gaps and repeated hours are resolved in the restaurant zone.
 */
export function nextScheduleChangeAt(nowMs, schedule) {
  const normalized = acceptRestaurantHours(schedule);
  if (!normalized) return null;
  const key = JSON.stringify(normalized);
  const horizon = 8 * 24 * 60 * 60 * 1000;
  const cached = scheduleChangeCache;
  if (cached.key === key && nowMs >= cached.from && nowMs < cached.from + horizon && (cached.at == null || cached.at > nowMs)) {
    return cached.at;
  }
  const openNow = restaurantIsOpen(new Date(nowMs), normalized);
  const start = civilParts(new Date(nowMs), normalized.timezone);
  const candidates = new Set();
  let cursor = { year: start.year, month: start.month, day: start.day, hour: 0, minute: 0 };
  for (let day = 0; day < 8; day += 1) {
    const noon = instantsForCivil(normalized.timezone, cursor.year, cursor.month, cursor.day, 12, 0)[0];
    const weekday = noon == null ? null : civilParts(new Date(noon), normalized.timezone).weekday;
    const row = weekday ? activeRow(normalized, weekday) : null;
    if (row) {
      const [openHour, openMinute] = row.opens.split(":").map(Number);
      const [closeHour, closeMinute] = row.closes.split(":").map(Number);
      for (const ts of boundaryInstants(normalized.timezone, { year: cursor.year, month: cursor.month, day: cursor.day, hour: openHour, minute: openMinute })) {
        candidates.add(ts);
      }
      const afterClose = addCivilMinutes({ year: cursor.year, month: cursor.month, day: cursor.day, hour: closeHour, minute: closeMinute }, 1);
      for (const ts of boundaryInstants(normalized.timezone, afterClose)) candidates.add(ts);
    }
    for (let hour = 0; hour < 24; hour += 1) {
      const instants = instantsForCivil(normalized.timezone, cursor.year, cursor.month, cursor.day, hour, 0);
      if (instants.length >= 2) candidates.add(instants[instants.length - 1]);
      if (instants.length === 0) {
        for (const ts of boundaryInstants(normalized.timezone, { year: cursor.year, month: cursor.month, day: cursor.day, hour, minute: 0 })) {
          candidates.add(ts);
        }
      }
    }
    cursor = addCivilMinutes(cursor, 24 * 60);
  }
  let at = null;
  for (const ts of candidates) {
    if (ts <= nowMs || ts > nowMs + horizon) continue;
    if (restaurantIsOpen(new Date(ts), normalized) === openNow) continue;
    if (at == null || ts < at) at = ts;
  }
  scheduleChangeCache = { key, from: nowMs, at };
  return at;
}

/** Weekday row, or the HOLIDAY row while holidayMode is on. Unknown hours are treated as closed. */
export function restaurantIsOpen(date, schedule) {
  const hours = schedule?.hours;
  if (!Array.isArray(hours) || !hours.length) return false;
  const clock = clockInZone(date, schedule.timezone);
  if (!clock.day) return false;
  const day = schedule.holidayMode ? "HOLIDAY" : clock.day;
  const entry = hours.find((hour) => hour.day === day);
  if (!entry?.opens || !entry?.closes) return false;
  return clock.time >= entry.opens && clock.time <= entry.closes;
}

/**
 * Idle wait before the next claim. Open, or the outside-hours override, stays on the
 * existing 3s delay and failure backoff. Closed never polls faster than 60s.
 */
export function pollDelayMs({ open, printOutsideHours, failures = 0 }) {
  if (printOutsideHours || open) return nextDelay(failures);
  return Math.max(CLOSED_POLL_MS, nextDelay(failures));
}

export async function loadConfig(configPath = defaultPaths().configPath) {
  const raw = await readFile(configPath, "utf8");
  const config = JSON.parse(raw);
  if (!config.apiBase || !config.token) throw new Error("config.json braucht apiBase und token.");
  return {
    apiBase: String(config.apiBase).replace(/\/$/, ""),
    token: String(config.token),
    printOutsideHours: Boolean(config.printOutsideHours),
    selectedPrinter: typeof config.selectedPrinter === "string" ? config.selectedPrinter : "",
    printerProfiles: readPrinterProfiles(config.printerProfiles),
  };
}

function readPrinterProfiles(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const profiles = {};
  for (const [name, profile] of Object.entries(value)) {
    if (!name.trim() || !profile || typeof profile !== "object") continue;
    profiles[name] = { fontSize: normalizeFontSize(profile.fontSize) };
  }
  return profiles;
}

export function fontSizeForPrinter(config, printerName) {
  return normalizeFontSize(config?.printerProfiles?.[printerName]?.fontSize);
}

export async function fetchRestaurantHours(config) {
  const response = await fetch(`${config.apiBase}/api/restaurant/hours`, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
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
    printOutsideHours: Object.prototype.hasOwnProperty.call(partial, "printOutsideHours")
      ? Boolean(partial.printOutsideHours)
      : Boolean(current.printOutsideHours),
    selectedPrinter: Object.prototype.hasOwnProperty.call(partial, "selectedPrinter")
      ? String(partial.selectedPrinter || "")
      : String(current.selectedPrinter || ""),
    printerProfiles: readPrinterProfiles(
      Object.prototype.hasOwnProperty.call(partial, "printerProfiles") ? partial.printerProfiles : current.printerProfiles,
    ),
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
export async function printLocalTest(printerName, { widthChars = 48, fontSize = "normal" } = {}) {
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
  const jobId = await sendRaw(printerName, buildEscPos(receipt, { fontSize }), "Pizza Blitz Testdruck");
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
  const jobId = await sendRaw(printerName, buildEscPos(receipt, { fontSize: fontSizeForPrinter(config, printerName) }), job.documentName || `pb-${job.id}`);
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

export async function runOnce(config, { log = appendLog, heartbeat: sendHeartbeat = true } = {}) {
  const printers = await cachedPrinters(log);
  if (sendHeartbeat && Date.now() - lastHeartbeat >= HEARTBEAT_MS) {
    await heartbeat(config, printers);
    lastHeartbeat = Date.now();
  }
  const claim = await request(config, `${config.apiBase}/api/print-agent/jobs/claim`, { method: "POST", body: "{}" });
  const body = await claim.json();
  if (!body.job) return { worked: false, printers, waiting: body.waiting ?? "EMPTY" };
  const job = body.job;
  try {
    const chosen = config.selectedPrinter && printers.some((printer) => printer.name === config.selectedPrinter && printer.online && isPhysicalPrinter(printer.name))
      ? config.selectedPrinter
      : "";
    const printerName = chosen || job.printerName || printers.find((printer) => printer.online && isPhysicalPrinter(printer.name))?.name;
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

export function createAgentRunner({ onStatus, deps = {} } = {}) {
  const sleep = deps.sleep ?? interruptibleSleep;
  const readConfig = deps.loadConfig ?? loadConfig;
  const claim = deps.runOnce ?? ((config) => runOnce(config, { heartbeat: false }));
  const loadHours = deps.fetchHours ?? fetchRestaurantHours;
  const beat = deps.heartbeat ?? heartbeat;
  const printersForBeat = deps.printers ?? cachedPrinters;
  const log = deps.log ?? appendLog;
  const clock = deps.now ?? Date.now;

  let stopped = false;
  let failures = 0;
  let running = null;
  let wakeWait = null;
  let hours = null;
  let nextClaimAt = 0;
  let nextHeartbeatAt = 0;
  let nextHoursAt = 0;
  let cadenceFast = null;

  function interruptibleSleep(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        wakeWait = null;
        resolve();
      }, ms);
      wakeWait = () => {
        clearTimeout(timer);
        wakeWait = null;
        resolve();
      };
    });
  }

  function wake() {
    wakeWait?.();
  }

  async function refreshHours(config) {
    try {
      const incoming = await loadHours(config);
      const accepted = acceptRestaurantHours(incoming);
      if (!accepted) await log("Öffnungszeiten unvollständig, der letzte gültige Plan bleibt aktiv.");
      else hours = accepted;
    } catch (error) {
      await log(`Öffnungszeiten nicht geladen: ${error instanceof Error ? error.message : "unbekannt"}`);
    }
    nextHoursAt = clock() + HOURS_REFRESH_MS;
  }

  function syncClaimCadence(config, now) {
    const open = restaurantIsOpen(new Date(now), hours);
    const outside = Boolean(config?.printOutsideHours);
    const fast = outside || open;
    if (cadenceFast === null) cadenceFast = fast;
    else if (fast !== cadenceFast) {
      cadenceFast = fast;
      if (fast) {
        if (nextClaimAt - now > OPEN_POLL_MS) nextClaimAt = now;
      } else if (nextClaimAt > now) {
        nextClaimAt = now + pollDelayMs({ open: false, printOutsideHours: false, failures });
      }
    }
    return { open, outside, pollMs: pollDelayMs({ open, printOutsideHours: outside, failures: 0 }) };
  }

  async function loop() {
    try {
      await refreshHours(await readConfig());
    } catch (error) {
      await log(`Öffnungszeiten nicht geladen: ${error instanceof Error ? error.message : "unbekannt"}`);
      nextHoursAt = clock() + HOURS_REFRESH_MS;
    }
    nextClaimAt = clock();
    nextHeartbeatAt = clock();
    let config;
    while (!stopped) {
      const now = clock();
      try {
        config = await readConfig();
        if (config.printOutsideHours && nextClaimAt - now > OPEN_POLL_MS) nextClaimAt = now;
        if (now >= nextHoursAt) await refreshHours(config);
        syncClaimCadence(config, clock());
        if (clock() >= nextHeartbeatAt) {
          const printers = await printersForBeat(log);
          await beat(config, printers);
          lastHeartbeat = clock();
          nextHeartbeatAt = clock() + HEARTBEAT_MS;
        }
        if (clock() >= nextClaimAt) {
          const result = await claim(config);
          failures = 0;
          const state = syncClaimCadence(config, clock());
          onStatus?.({ ok: true, printers: result.printers, waiting: result.waiting, ...state });
          nextClaimAt = clock() + (result.worked ? 0 : state.pollMs);
        }
      } catch (error) {
        failures += 1;
        const message = error instanceof Error ? error.message : "Agentfehler";
        await log(message);
        const open = restaurantIsOpen(new Date(clock()), hours);
        const delay = pollDelayMs({ open, printOutsideHours: Boolean(config?.printOutsideHours), failures });
        nextClaimAt = clock() + delay;
        nextHeartbeatAt = clock() + delay;
        onStatus?.({ ok: false, error: message, printers: printerCache.printers, open, printOutsideHours: Boolean(config?.printOutsideHours), pollMs: delay });
      }
      if (stopped) break;
      const boundary = config?.printOutsideHours || !hours ? null : nextScheduleChangeAt(clock(), hours);
      const wait = Math.max(0, Math.min(nextClaimAt, nextHeartbeatAt, nextHoursAt, boundary ?? Infinity) - clock());
      if (wait > 0) await sleep(wait);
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
      wake();
    },
    wake,
    async once() {
      const config = await readConfig();
      const result = await runOnce(config);
      return result.worked;
    },
  };
}
