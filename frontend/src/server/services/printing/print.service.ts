import { randomUUID, timingSafeEqual } from "node:crypto";
import { Prisma, type PrintJobStatus, type PrismaClient } from "@prisma/client";
import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";
import { hashToken, newToken } from "@/server/utils/password";
import { schedulePublish } from "@/server/services/realtime/publish";
import type { InvoiceView } from "@/components/admin/InvoiceDocument";
import { publicShopName } from "@/lib/shop-name";
import { issueInvoiceForOrder } from "@/server/services/invoices/invoice.service";
import { ensurePrintStorage } from "./print-schema";
import { isQaOrder } from "@/server/services/orders/qa-order";
import {
  buildThermalReceipt,
  buildThermalTestReceipt,
  receiptItemFromInvoiceLine,
  receiptItemFromOrderItem,
  type ReceiptItem,
  type ReceiptPayload,
} from "./receipt-lines";

const STALE_MS = 15 * 60_000;
const ABANDON_MS = 3 * 60_000;
/** Empty polls stay cheap. Recovery still runs well inside the 3-minute abandon window. */
export const CLAIM_MAINTENANCE_MS = 60_000;
let lastClaimMaintenanceAt = 0;

export function claimMaintenanceDue(now = Date.now(), lastAt = lastClaimMaintenanceAt, interval = CLAIM_MAINTENANCE_MS) {
  if (!lastAt) return true;
  return now - lastAt >= interval;
}
const jobInclude = { printer: { include: { agent: true } }, invoice: { select: { id: true, number: true } } } satisfies Prisma.PrintJobInclude;

export const PRINT_STATUS_LABEL: Record<PrintJobStatus, string> = {
  PENDING: "Warteschlange",
  PROCESSING: "Wird gedruckt",
  SUBMITTED: "Druckauftrag gesendet",
  PRINTED: "Gedruckt",
  FAILED: "Druck fehlgeschlagen",
};

function tokensEqual(storedHash: string, token: string) {
  const next = Buffer.from(hashToken(token));
  const current = Buffer.from(storedHash);
  return next.length === current.length && timingSafeEqual(next, current);
}

function presentJob(job: Prisma.PrintJobGetPayload<{ include: typeof jobInclude }>) {
  const seen = job.printer?.agent.lastSeenAt?.getTime() ?? 0;
  const agentOnline = Boolean(job.printer && !job.printer.agent.revokedAt && Date.now() - seen <= STALE_MS);
  return {
    ...job,
    statusLabel: PRINT_STATUS_LABEL[job.status],
    printerConnected: job.printer ? agentOnline && job.printer.online : false,
    connectionLabel: job.printer && agentOnline && job.printer.online ? "Verbunden" : "Drucker nicht verbunden",
  };
}

async function settingsRow() {
  await ensurePrintStorage();
  return prisma.printSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default" },
  });
}

async function note(invoiceId: string | null | undefined, type: string, detail: string) {
  if (!invoiceId) return;
  await prisma.invoiceEvent.create({ data: { invoiceId, type, detail } }).catch(() => undefined);
}

async function touchOrder(orderId: string | null | undefined) {
  if (!orderId) return;
  await prisma.order.update({ where: { id: orderId }, data: { updatedAt: new Date() } }).catch(() => undefined);
  await prisma.realtimeOutbox.create({
    data: { type: "print.status", payload: { eventId: randomUUID(), orderId } },
  }).catch(() => undefined);
  schedulePublish();
}

const PRINTABLE_STATUSES = ["PENDING", "ACCEPTED", "PREPARING", "READY_FOR_PICKUP", "OUT_FOR_DELIVERY", "COMPLETED"] as const;

/**
 * Durable "print this order" marker. Cheap enough for the checkout response; the invoice and job are
 * built by processCheckoutPrint, which drainPrintIntents also retries on every agent poll.
 */
export async function recordConfirmedPrintIntent(orderId: string) {
  await ensurePrintStorage();
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, status: true, notes: true, idempotencyKey: true },
  });
  if (!order || isQaOrder(order)) return { skipped: "qa" as const };
  if (!PRINTABLE_STATUSES.includes(order.status as (typeof PRINTABLE_STATUSES)[number])) return { skipped: "not-confirmed" as const };
  await prisma.printIntent.upsert({
    where: { orderId_dedupeKey: { orderId, dedupeKey: "AUTO" } },
    create: { orderId, dedupeKey: "AUTO" },
    update: {},
  });
  const { markPrintWorkPending } = await import("./print-idle");
  markPrintWorkPending();
  return { skipped: null };
}

/** One automatic print when the order is placed. The admin portal does not have to be open. */
export async function queueConfirmedPrint(orderId: string) {
  const intent = await recordConfirmedPrintIntent(orderId);
  if (intent.skipped) return { skipped: intent.skipped };
  return processCheckoutPrint(orderId);
}

/** Invoice plus two identical receipt jobs. A second call does not add more. */
export async function processCheckoutPrint(orderId: string) {
  const started = Date.now();
  await ensurePrintStorage();
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, status: true, notes: true, idempotencyKey: true },
  });
  if (!order || isQaOrder(order)) return { skipped: "qa" as const, ms: Date.now() - started };
  if (!PRINTABLE_STATUSES.includes(order.status as (typeof PRINTABLE_STATUSES)[number])) {
    return { skipped: "not-confirmed" as const, ms: Date.now() - started };
  }
  const intent = await prisma.printIntent.findUnique({ where: { orderId_dedupeKey: { orderId, dedupeKey: "AUTO" } } });
  if (!intent) return { skipped: "no-intent" as const, ms: Date.now() - started };
  if (intent.processedAt) return { skipped: "done" as const, ms: Date.now() - started };
  if (order.status === "CANCELLED" || order.status === "REJECTED") {
    await cancelPendingPrints(orderId);
    await prisma.printIntent.update({ where: { id: intent.id }, data: { processedAt: new Date(), lastError: null } });
    return { skipped: "closed" as const, ms: Date.now() - started };
  }
  try {
    const invoice = await issueInvoiceForOrder(orderId, { allowPending: order.status === "PENDING" });
    const settings = await settingsRow();
    let printerId = settings.defaultPrinterId;
    if (printerId) {
      const printer = await prisma.printDevice.findUnique({ where: { id: printerId }, select: { id: true } });
      if (!printer) printerId = null;
    }
    if (settings.autoPrint && invoice.kind === "INVOICE") {
      const paper = thermalPaper(settings.paper);
      for (const copy of [
        { dedupeKey: "AUTO", detail: "Automatischer Bon-Druckauftrag angelegt." },
        { dedupeKey: "AUTO-2", detail: "Zweiter Bon-Druckauftrag angelegt." },
      ]) {
        await createJob({
          invoiceId: invoice.id,
          orderId,
          dedupeKey: copy.dedupeKey,
          paper,
          printerId,
          detail: copy.detail,
        });
      }
    }
    await prisma.printIntent.update({ where: { id: intent.id }, data: { processedAt: new Date(), lastError: null } });
    return { invoiceId: invoice.id, ms: Date.now() - started };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Druckauftrag konnte nicht angelegt werden.";
    await prisma.printIntent.update({ where: { id: intent.id }, data: { lastError: message.slice(0, 300) } }).catch(() => undefined);
    throw error;
  }
}

export type PrintPaperKind = "A4" | "ROLL_80" | "ROLL_58";

/** Supported printer setups. ESC/POS models get raw bytes; anything else goes through its Windows driver as PDF. */
export const PRINTER_MODELS = {
  VRETTI_V330M: { label: "Vretti V330M (80 mm, ESC/POS)", mode: "ESCPOS" },
  ESCPOS_GENERIC: { label: "Anderer ESC/POS-Bondrucker", mode: "ESCPOS" },
  WINDOWS_DRIVER: { label: "Anderer Drucker (Windows-Treiber, PDF)", mode: "DRIVER_PDF" },
} as const;
export type PrinterModel = keyof typeof PRINTER_MODELS;

function printerModelOf(value: string | null | undefined): PrinterModel {
  return value && value in PRINTER_MODELS ? (value as PrinterModel) : "VRETTI_V330M";
}

function printModeFor(paper: PrintPaperKind, model: string | null | undefined): "ESCPOS" | "DRIVER_PDF" {
  if (paper === "A4") return "DRIVER_PDF";
  return PRINTER_MODELS[printerModelOf(model)].mode;
}

function thermalPaper(value: string | null | undefined): "ROLL_80" | "ROLL_58" {
  return value === "ROLL_58" ? "ROLL_58" : "ROLL_80";
}

function pagePathForJob(jobId: string, claimToken: string, paper: PrintPaperKind) {
  const path = paper === "A4" ? `/agent-invoice/${jobId}` : `/agent-receipt/${jobId}`;
  return `${path}?claim=${encodeURIComponent(claimToken)}`;
}

async function createJob(input: {
  invoiceId: string | null;
  orderId: string | null;
  dedupeKey: string;
  paper: PrintPaperKind;
  printerId: string | null;
  detail: string;
}) {
  try {
    const job = await prisma.printJob.create({
      data: {
        invoiceId: input.invoiceId,
        orderId: input.orderId,
        dedupeKey: input.dedupeKey,
        paper: input.paper,
        printerId: input.printerId,
        documentName: "",
      },
      include: jobInclude,
    });
    await prisma.printJob.update({ where: { id: job.id }, data: { documentName: `pb-${job.id}.pdf` } });
    await note(input.invoiceId, "PRINT_QUEUED", input.detail);
    await touchOrder(input.orderId);
    const { markPrintWorkPending } = await import("./print-idle");
    markPrintWorkPending();
    return job;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && input.invoiceId) {
      const existing = await prisma.printJob.findUnique({
        where: { invoiceId_dedupeKey: { invoiceId: input.invoiceId, dedupeKey: input.dedupeKey } },
        include: jobInclude,
      });
      if (existing) return existing;
    }
    throw error;
  }
}

export async function cancelPendingPrints(orderId: string) {
  await ensurePrintStorage();
  await prisma.printJob.updateMany({
    where: { orderId, status: "PENDING" },
    data: { status: "FAILED", lastError: "Bestellung storniert. Der Auftrag wurde nicht an den Drucker gesendet." },
  });
}

export async function recoverAbandonedJobs(now = new Date()) {
  await ensurePrintStorage();
  const cutoff = new Date(now.getTime() - ABANDON_MS);
  await prisma.$executeRaw`
    UPDATE "PrintJob"
    SET "status" = 'PENDING',
        "claimToken" = NULL,
        "claimedByAgentId" = NULL,
        "lastError" = 'Verarbeitung abgebrochen. Der Auftrag liegt wieder in der Warteschlange.',
        "updatedAt" = NOW()
    WHERE "status" = 'PROCESSING'
      AND "processingStartedAt" < ${cutoff}
      AND "attempts" < "maxAttempts"
  `;
  await prisma.$executeRaw`
    UPDATE "PrintJob"
    SET "status" = 'FAILED',
        "lastError" = 'Verarbeitung abgebrochen und Versuchslimit erreicht.',
        "updatedAt" = NOW()
    WHERE "status" = 'PROCESSING'
      AND "processingStartedAt" < ${cutoff}
      AND "attempts" >= "maxAttempts"
  `;
}

export async function drainPrintIntents(limit = 5) {
  await ensurePrintStorage();
  const pending = await prisma.printIntent.findMany({
    where: { processedAt: null },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { orderId: true },
  });
  for (const intent of pending) {
    try {
      await processCheckoutPrint(intent.orderId);
    } catch (error) {
      console.warn("[print] intent", error instanceof Error ? error.message : "failed");
    }
  }
}

export async function printingOverview() {
  await ensurePrintStorage();
  await drainPrintIntents();
  await recoverAbandonedJobs();
  const [settings, agents, jobs, counts] = await Promise.all([
    settingsRow(),
    // Live computers first, newest contact first, so Admin never pre-selects an old pairing by accident.
    prisma.printAgent.findMany({
      orderBy: [{ revokedAt: { sort: "desc", nulls: "first" } }, { lastSeenAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      include: { printers: { orderBy: { windowsName: "asc" } } },
    }),
    prisma.printJob.findMany({ orderBy: { createdAt: "desc" }, take: 50, include: jobInclude }),
    prisma.printJob.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  const now = Date.now();
  return {
    settings,
    autoPrint: settings.autoPrint,
    paper: thermalPaper(settings.paper),
    printerModel: printerModelOf(settings.printerModel),
    printerModels: Object.entries(PRINTER_MODELS).map(([id, model]) => ({ id, label: model.label, mode: model.mode })),
    agents: agents.map((agent) => {
      const fresh = Boolean(!agent.revokedAt && agent.lastSeenAt && now - agent.lastSeenAt.getTime() <= STALE_MS);
      const physicalOnline = agent.printers.some((printer) => printer.online && isPhysicalPrinter(printer.windowsName));
      let connectionState: "revoked" | "offline" | "online_no_printer" | "online" = "offline";
      if (agent.revokedAt) connectionState = "revoked";
      else if (fresh && physicalOnline) connectionState = "online";
      else if (fresh) connectionState = "online_no_printer";
      return {
        id: agent.id,
        name: agent.name,
        tokenPrefix: agent.tokenPrefix,
        revokedAt: agent.revokedAt,
        lastSeenAt: agent.lastSeenAt,
        connected: fresh,
        connectionState,
        printers: agent.printers.map((printer) => ({
          ...printer,
          // A computer that stopped reporting cannot vouch for its printers.
          online: fresh && printer.online,
          physical: isPhysicalPrinter(printer.windowsName),
          isDefault: printer.id === settings.defaultPrinterId,
          connectionLabel:
            fresh && printer.online
              ? "Verbunden"
              : "Drucker nicht verbunden",
        })),
      };
    }),
    jobs: jobs.map(presentJob),
    counts: Object.fromEntries(counts.map((row) => [row.status, row._count._all])),
    statusLabels: PRINT_STATUS_LABEL,
    note: "Gedruckt bedeutet, dass der Windows-Spooler den Abschluss gemeldet hat. Das ist kein Nachweis, dass Papier ausgegeben wurde. Druckauftrag gesendet bedeutet nur, dass Windows den Auftrag angenommen hat.",
  };
}

export async function updatePrintSettings(input: {
  autoPrint?: boolean;
  defaultPrinterId?: string | null;
  paper?: "ROLL_80" | "ROLL_58";
  printerModel?: PrinterModel;
  receiptHeader?: string;
}) {
  await ensurePrintStorage();
  if (input.defaultPrinterId) {
    const printer = await prisma.printDevice.findUnique({ where: { id: input.defaultPrinterId }, include: { agent: true } });
    if (!printer || printer.agent.revokedAt) throw new HttpError(400, "Dieser Drucker ist nicht registriert.", "PRINTER");
    if (!isPhysicalPrinter(printer.windowsName)) {
      throw new HttpError(400, "Bitte einen echten Thermodrucker wählen (kein virtueller Windows-Drucker).", "PRINTER");
    }
    const agentFresh =
      !printer.agent.revokedAt &&
      printer.agent.lastSeenAt &&
      Date.now() - printer.agent.lastSeenAt.getTime() <= STALE_MS;
    if (!agentFresh) {
      throw new HttpError(
        400,
        "Der Computer mit diesem Drucker ist offline. Starten Sie die App „Pizza Blitz Drucker“ und speichern Sie erneut.",
        "PRINTER_OFFLINE",
      );
    }
  }
  return prisma.printSettings.upsert({
    where: { id: "default" },
    update: {
      autoPrint: input.autoPrint,
      defaultPrinterId: input.defaultPrinterId === undefined ? undefined : input.defaultPrinterId,
      paper: input.paper,
      printerModel: input.printerModel,
      receiptHeader: input.receiptHeader?.trim(),
    },
    create: {
      id: "default",
      autoPrint: input.autoPrint ?? true,
      defaultPrinterId: input.defaultPrinterId ?? null,
      paper: input.paper ?? "ROLL_80",
      printerModel: input.printerModel ?? "VRETTI_V330M",
      receiptHeader: input.receiptHeader?.trim() ?? "",
    },
  });
}

export async function createPrintAgent(name: string) {
  await ensurePrintStorage();
  const token = `pbpa_${newToken()}`;
  const agent = await prisma.printAgent.create({
    data: { name: name.trim().slice(0, 80), tokenHash: hashToken(token), tokenPrefix: token.slice(0, 12) },
  });
  return { agent: { id: agent.id, name: agent.name, tokenPrefix: agent.tokenPrefix }, token };
}

export async function rotatePrintAgent(id: string) {
  await ensurePrintStorage();
  const token = `pbpa_${newToken()}`;
  const agent = await prisma.printAgent.update({
    where: { id },
    data: { tokenHash: hashToken(token), tokenPrefix: token.slice(0, 12), revokedAt: null },
  });
  const { forgetPrintAgentCache } = await import("./print-idle");
  forgetPrintAgentCache(id);
  return { agent: { id: agent.id, name: agent.name, tokenPrefix: agent.tokenPrefix }, token };
}

export async function revokePrintAgent(id: string) {
  await ensurePrintStorage();
  await prisma.printAgent.update({ where: { id }, data: { revokedAt: new Date() } });
  const { forgetPrintAgentCache } = await import("./print-idle");
  forgetPrintAgentCache(id);
  return { revoked: true };
}

/** Remove every offline / never-seen pairing so Admin only keeps live computers. */
export async function revokeOfflinePrintAgents() {
  await ensurePrintStorage();
  const now = Date.now();
  const agents = await prisma.printAgent.findMany({ where: { revokedAt: null }, select: { id: true, lastSeenAt: true } });
  const staleIds = agents
    .filter((agent) => !agent.lastSeenAt || now - agent.lastSeenAt.getTime() > STALE_MS)
    .map((agent) => agent.id);
  if (!staleIds.length) return { revoked: 0 };
  await prisma.printAgent.updateMany({ where: { id: { in: staleIds } }, data: { revokedAt: new Date() } });
  const { forgetPrintAgentCache } = await import("./print-idle");
  for (const id of staleIds) forgetPrintAgentCache(id);
  return { revoked: staleIds.length };
}

export async function authenticatePrintAgent(token: string) {
  await ensurePrintStorage();
  if (!token.startsWith("pbpa_") || token.length < 20) throw new HttpError(401, "Ungültiger Druck-Agent.", "PRINT_AGENT");
  const agent = await prisma.printAgent.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!agent || agent.revokedAt || !tokensEqual(agent.tokenHash, token)) {
    throw new HttpError(401, "Ungültiger Druck-Agent.", "PRINT_AGENT");
  }
  return agent;
}

/** File and virtual queues are not the restaurant's printer. */
export function isPhysicalPrinter(name: string) {
  return !/microsoft print to pdf|xps document writer|onenote|fax|adobe pdf|cutepdf|pdf24|foxit/i.test(name);
}

/** The online physical printer of this agent that jobs go to. Null keeps jobs pending until a printer is back. */
async function resolveConnectedPrinter(agentId: string, preferredName?: string) {
  const settings = await settingsRow();
  const current = settings.defaultPrinterId
    ? await prisma.printDevice.findUnique({ where: { id: settings.defaultPrinterId } })
    : null;
  if (current && current.agentId === agentId) {
    if (current.online && isPhysicalPrinter(current.windowsName)) return current.id;
    return null;
  }
  // The saved printer belongs to another computer that is still running: that computer prints, not this one.
  if (current) {
    const owner = await prisma.printAgent.findUnique({ where: { id: current.agentId } });
    const ownerFresh = owner && !owner.revokedAt && owner.lastSeenAt && Date.now() - owner.lastSeenAt.getTime() <= STALE_MS;
    if (ownerFresh) return null;
  }
  const devices = await prisma.printDevice.findMany({
    where: { agentId, online: true },
    orderBy: { windowsName: "asc" },
  });
  const physical = devices.filter((device) => isPhysicalPrinter(device.windowsName));
  // Same Windows name as the saved printer first: a re-paired PC keeps printing on the printer the owner chose.
  const chosen =
    physical.find((device) => device.windowsName === current?.windowsName) ??
    physical.find((device) => device.windowsName === preferredName) ??
    physical[0];
  if (!chosen) return null;
  await prisma.printSettings.update({ where: { id: "default" }, data: { defaultPrinterId: chosen.id } });
  return chosen.id;
}

export async function recordPrinters(agentId: string, printers: Array<{ name: string; online: boolean; preferred?: boolean }>) {
  await ensurePrintStorage();
  const now = new Date();
  const agent = await prisma.printAgent.update({ where: { id: agentId }, data: { lastSeenAt: now } });
  // Same Windows PC name = same machine. Drop older pairings so Admin is not filled with offline clones.
  if (agent.name.trim()) {
    const replaced = await prisma.printAgent.findMany({
      where: { id: { not: agentId }, name: agent.name, revokedAt: null },
      select: { id: true },
    });
    if (replaced.length) {
      await prisma.printAgent.updateMany({
        where: { id: { in: replaced.map((row) => row.id) } },
        data: { revokedAt: now },
      });
      const { forgetPrintAgentCache } = await import("./print-idle");
      for (const row of replaced) forgetPrintAgentCache(row.id);
    }
  }
  const names = new Set<string>();
  for (const printer of printers) {
    const windowsName = printer.name.trim().slice(0, 200);
    if (!windowsName) continue;
    names.add(windowsName);
    await prisma.printDevice.upsert({
      where: { agentId_windowsName: { agentId, windowsName } },
      update: { online: printer.online, lastSeenAt: now },
      create: { agentId, windowsName, online: printer.online, lastSeenAt: now },
    });
  }
  await prisma.printDevice.updateMany({
    where: { agentId, windowsName: { notIn: [...names] } },
    data: { online: false },
  });
  const preferred = printers.find((printer) => printer.preferred && printer.online && isPhysicalPrinter(printer.name));
  await resolveConnectedPrinter(agentId, preferred?.name);
}

export async function claimNextJob(agentId: string) {
  await ensurePrintStorage();
  const now = Date.now();
  if (claimMaintenanceDue(now)) {
    lastClaimMaintenanceAt = now;
    await drainPrintIntents();
    await recoverAbandonedJobs();
  }
  const printerId = await resolveConnectedPrinter(agentId);
  // No online printer on this computer: leave every job PENDING so nothing is lost while the printer is off.
  if (!printerId) return { job: null as null, waiting: "NO_PRINTER" as const };
  const claimToken = newToken();
  const rows = await prisma.$transaction(async (tx) => {
    return tx.$queryRaw<Array<{ id: string }>>`
      WITH next_job AS (
        SELECT "id" FROM "PrintJob"
        WHERE "status" = 'PENDING'
          AND "attempts" < "maxAttempts"
        ORDER BY "createdAt" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE "PrintJob" AS job
      SET "status" = 'PROCESSING',
          "processingStartedAt" = NOW(),
          "attempts" = job."attempts" + 1,
          "claimToken" = ${claimToken},
          "claimedByAgentId" = ${agentId},
          "printerId" = ${printerId},
          "updatedAt" = NOW()
      FROM next_job
      WHERE job."id" = next_job."id"
      RETURNING job."id"
    `;
  });
  const id = rows[0]?.id;
  if (!id) return { job: null as null, waiting: "EMPTY" as const };
  const [claimed, settings] = await Promise.all([prisma.printJob.findUnique({ where: { id }, include: jobInclude }), settingsRow()]);
  if (!claimed) return { job: null as null, waiting: "EMPTY" as const };
  // The agent only drives the thermal printer; an A4 page shrunk onto an 80 mm roll is unreadable.
  // Legacy A4 jobs (queued before thermal receipts) are printed as a receipt instead.
  const job =
    claimed.paper === "A4"
      ? await prisma.printJob.update({ where: { id }, data: { paper: thermalPaper(settings.paper) }, include: jobInclude })
      : claimed;
  const paper = thermalPaper(job.paper) as PrintPaperKind;
  return {
    job: {
      id: job.id,
      claimToken,
      paper,
      mode: printModeFor(paper, settings.printerModel),
      receiptPath: paper === "A4" ? null : `/api/print-agent/jobs/${job.id}/receipt?claim=${encodeURIComponent(claimToken)}`,
      pagePath: pagePathForJob(job.id, claimToken, paper),
      documentName: job.documentName || `pb-${job.id}.pdf`,
      invoiceNumber: job.invoice?.number ?? null,
      printerName: job.printer?.windowsName ?? null,
      attempts: job.attempts,
      maxAttempts: job.maxAttempts,
    },
  };
}

function textRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

export function invoiceView(invoice: {
  id: string;
  number: string;
  kind: InvoiceView["kind"];
  status: InvoiceView["status"];
  orderId: string;
  orderPublicNumber: number;
  issuedAt: Date;
  customerName: string;
  customerEmail: string;
  paymentMethod: string;
  paymentStatus: string;
  totalCents: number;
  taxNote: string;
  businessJson: unknown;
  customerJson: unknown;
  totalsJson: unknown;
  items: Array<{ id: string; position: number; sku?: string; description: string; quantity: number; unitPriceCents: number; lineTotalCents: number }>;
}): InvoiceView {
  const totals = invoice.totalsJson;
  const totalsRecord = totals && typeof totals === "object" && !Array.isArray(totals) ? (totals as InvoiceView["totalsJson"]) : {
    subtotalCents: 0,
    discountCents: 0,
    deliveryFeeCents: 0,
    totalCents: invoice.totalCents,
    amountPaidCents: 0,
    balanceCents: invoice.totalCents,
  };
  return {
    id: invoice.id,
    number: invoice.number,
    kind: invoice.kind,
    status: invoice.status,
    orderId: invoice.orderId,
    orderPublicNumber: invoice.orderPublicNumber,
    issuedAt: invoice.issuedAt.toISOString(),
    customerName: invoice.customerName,
    customerEmail: invoice.customerEmail,
    paymentMethod: invoice.paymentMethod,
    paymentStatus: invoice.paymentStatus,
    totalCents: invoice.totalCents,
    taxNote: invoice.taxNote,
    businessJson: textRecord(invoice.businessJson),
    customerJson: textRecord(invoice.customerJson),
    totalsJson: totalsRecord,
    items: invoice.items.map((item) => ({
      id: item.id,
      position: item.position,
      sku: item.sku ?? "",
      description: item.description,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      lineTotalCents: item.lineTotalCents,
    })),
    events: [],
  };
}

async function printableInvoice(jobId: string, claimToken: string) {
  const job = await prisma.printJob.findUnique({
    where: { id: jobId },
    include: { invoice: { include: { items: { orderBy: { position: "asc" as const } } } } },
  });
  if (!job || job.claimToken !== claimToken || (job.status !== "PROCESSING" && job.status !== "SUBMITTED")) return null;
  return job;
}

export async function invoiceForPrintClaim(jobId: string, claimToken: string) {
  await ensurePrintStorage();
  const job = await printableInvoice(jobId, claimToken);
  if (!job?.invoice) return null;
  return invoiceView(job.invoice);
}

/**
 * Bon rows with the real size and add-ons from the ordered items. The invoice text joins product, size
 * and add-ons into one string, so it cannot tell "Gross ca.32cm" from an add-on. Each invoice line is
 * matched to its order item by number, quantity and total; unmatched lines fall back to the text.
 */
async function receiptItems(view: InvoiceView): Promise<ReceiptItem[]> {
  const unused = await prisma.orderItem.findMany({
    where: { orderId: view.orderId },
    select: {
      sku: true,
      productName: true,
      variantLabel: true,
      variantDetail: true,
      customizationJson: true,
      discountPercent: true,
      originalUnitPriceCents: true,
      quantity: true,
      lineTotalCents: true,
    },
  });
  return view.items.map((item) => {
    const index = unused.findIndex(
      (orderItem) => orderItem.sku === item.sku && orderItem.quantity === item.quantity && orderItem.lineTotalCents === item.lineTotalCents,
    );
    if (index === -1) return receiptItemFromInvoiceLine(item);
    const [orderItem] = unused.splice(index, 1);
    return receiptItemFromOrderItem(orderItem!, item);
  });
}

/** Bon-only shop name. The stored invoice snapshot and the A4 invoice keep the registered trade name. */
function withReceiptHeader(view: InvoiceView, header: string): InvoiceView {
  const name = publicShopName(header);
  return name ? { ...view, businessJson: { ...view.businessJson, tradeName: name } } : view;
}

export async function printPageForClaim(jobId: string, claimToken: string) {
  await ensurePrintStorage();
  const job = await printableInvoice(jobId, claimToken);
  if (!job) return null;
  const paper = (job.paper === "A4" || job.paper === "ROLL_58" || job.paper === "ROLL_80" ? job.paper : "ROLL_80") as PrintPaperKind;
  const settings = await settingsRow();
  const view = job.invoice ? invoiceView(job.invoice) : null;
  const thermal = Boolean(view) && paper !== "A4";
  return {
    testPage: !job.invoice,
    paper,
    invoice: view && thermal ? withReceiptHeader(view, settings.receiptHeader) : view,
    receiptItems: view && thermal ? await receiptItems(view) : undefined,
  };
}

export async function jobDocument(agentId: string, jobId: string, claimToken: string) {
  await ensurePrintStorage();
  const job = await printableInvoice(jobId, claimToken);
  if (!job || job.claimedByAgentId !== agentId) throw new HttpError(404, "Druckauftrag nicht gefunden.", "PRINT_JOB");
  const paper = (job.paper === "A4" || job.paper === "ROLL_58" || job.paper === "ROLL_80" ? job.paper : "ROLL_80") as PrintPaperKind;
  return { pagePath: pagePathForJob(job.id, claimToken, paper) };
}

/** ESC/POS lines for the claiming agent, built from the stored invoice snapshot. */
export async function receiptForClaim(agentId: string, jobId: string, claimToken: string): Promise<ReceiptPayload> {
  await ensurePrintStorage();
  const job = await printableInvoice(jobId, claimToken);
  if (!job || job.claimedByAgentId !== agentId) throw new HttpError(404, "Druckauftrag nicht gefunden.", "PRINT_JOB");
  const paper = thermalPaper(job.paper);
  const settings = await settingsRow();
  if (!job.invoice) {
    const printer = job.printerId ? await prisma.printDevice.findUnique({ where: { id: job.printerId } }) : null;
    return buildThermalTestReceipt(paper, printer?.windowsName ?? null, settings.receiptHeader.trim() || undefined);
  }
  const view = invoiceView(job.invoice);
  return buildThermalReceipt(withReceiptHeader(view, settings.receiptHeader), paper, await receiptItems(view));
}

export async function reportJob(
  agentId: string,
  jobId: string,
  input: { claimToken: string; outcome: "SUBMITTED" | "FAILED" | "SPOOLER_COMPLETED"; error?: string },
) {
  await ensurePrintStorage();
  const job = await prisma.printJob.findUnique({ where: { id: jobId } });
  if (!job || job.claimedByAgentId !== agentId || job.claimToken !== input.claimToken) {
    throw new HttpError(404, "Druckauftrag nicht gefunden.", "PRINT_JOB");
  }
  if (job.status === "PRINTED") return presentJob(await prisma.printJob.findUniqueOrThrow({ where: { id: jobId }, include: jobInclude }));
  const error = input.error?.trim().slice(0, 300) || null;
  if (input.outcome === "SPOOLER_COMPLETED") {
    const updated = await prisma.printJob.update({
      where: { id: jobId },
      data: { status: "PRINTED", printedAt: new Date(), submittedAt: job.submittedAt ?? new Date(), lastError: null },
      include: jobInclude,
    });
    await note(job.invoiceId, "PRINT_SPOOLER", "Der Windows-Spooler hat den Abschluss gemeldet. Das bestätigt nicht die Papierausgabe.");
    await touchOrder(job.orderId);
    return presentJob(updated);
  }
  if (input.outcome === "SUBMITTED") {
    const updated = await prisma.printJob.update({
      where: { id: jobId },
      data: { status: "SUBMITTED", submittedAt: new Date(), lastError: error },
      include: jobInclude,
    });
    await note(job.invoiceId, "PRINT_SUBMITTED", "Der Auftrag wurde an Windows übergeben und ist nicht als gedruckt markiert.");
    await touchOrder(job.orderId);
    return presentJob(updated);
  }
  const retry = job.attempts < job.maxAttempts;
  const updated = await prisma.printJob.update({
    where: { id: jobId },
    data: retry
      ? { status: "PENDING", claimToken: null, claimedByAgentId: null, lastError: error || "Drucken fehlgeschlagen." }
      : { status: "FAILED", lastError: error || "Drucken fehlgeschlagen." },
    include: jobInclude,
  });
  await note(job.invoiceId, "PRINT_FAILED", updated.lastError || "Drucken fehlgeschlagen.");
  await touchOrder(job.orderId);
  return presentJob(updated);
}

export async function retryPrintJob(id: string) {
  await ensurePrintStorage();
  const job = await prisma.printJob.findUnique({ where: { id } });
  if (!job) throw new HttpError(404, "Druckauftrag nicht gefunden.", "PRINT_JOB");
  if (job.status === "PROCESSING") throw new HttpError(409, "Der Auftrag wird gerade verarbeitet.", "PRINT_JOB");
  const updated = await prisma.printJob.update({
    where: { id },
    data: { status: "PENDING", attempts: 0, lastError: null, claimToken: null, claimedByAgentId: null, processingStartedAt: null },
    include: jobInclude,
  });
  await note(job.invoiceId, "PRINT_RETRY", "Ein Administrator hat den Druckauftrag erneut in die Warteschlange gelegt.");
  return presentJob(updated);
}

/** Manual A4 reprint is not used by the agent queue; Admin Rechnungen still uses browser Drucken / PDF. */
export async function reprintInvoice(invoiceId: string) {
  return reprintReceipt(invoiceId);
}

/** Queue another thermal POS receipt for an existing invoice snapshot. */
export async function reprintReceipt(invoiceId: string) {
  await ensurePrintStorage();
  const invoice = await prisma.invoice.findUnique({ where: { id: invoiceId } });
  if (!invoice) throw new HttpError(404, "Rechnung nicht gefunden.", "PRINT_JOB");
  const settings = await settingsRow();
  const job = await createJob({
    invoiceId: invoice.id,
    orderId: invoice.orderId,
    dedupeKey: `REPRINT:${randomUUID()}`,
    paper: thermalPaper(settings.paper),
    printerId: settings.defaultPrinterId,
    detail: "Manueller Bon-Nachdruck angelegt.",
  });
  return presentJob(await prisma.printJob.findUniqueOrThrow({ where: { id: job.id }, include: jobInclude }));
}

/**
 * Print from the order screen. Uses the order's existing invoice snapshot, or issues it once if missing.
 * "receipt" queues a thermal POS receipt for the shop PC; "invoice" only returns the invoice id for the A4 browser print.
 */
export async function printOrder(orderId: string, target: "receipt" | "invoice") {
  const invoice = await issueInvoiceForOrder(orderId, { allowPending: true });
  if (target === "invoice") return { invoiceId: invoice.id, job: null };
  return { invoiceId: invoice.id, job: await reprintReceipt(invoice.id) };
}

export async function queueTestPage(printerId: string) {
  await ensurePrintStorage();
  const printer = await prisma.printDevice.findUnique({ where: { id: printerId }, include: { agent: true } });
  if (!printer || printer.agent.revokedAt) throw new HttpError(400, "Dieser Drucker ist nicht registriert.", "PRINTER");
  if (!isPhysicalPrinter(printer.windowsName)) {
    throw new HttpError(400, "Bitte einen echten Thermodrucker für den Test wählen.", "PRINTER");
  }
  const agentFresh =
    !printer.agent.revokedAt &&
    printer.agent.lastSeenAt &&
    Date.now() - printer.agent.lastSeenAt.getTime() <= STALE_MS;
  if (!agentFresh) {
    throw new HttpError(
      400,
      "Der Computer ist offline. Starten Sie die App „Pizza Blitz Drucker“, dann erneut „Testdruck“.",
      "PRINTER_OFFLINE",
    );
  }
  if (!printer.online) {
    throw new HttpError(
      400,
      `Windows meldet „${printer.windowsName}“ als offline. Prüfen Sie Kabel/Strom und klicken Sie in der App auf „Drucker aktualisieren“.`,
      "PRINTER_OFFLINE",
    );
  }
  const settings = await settingsRow();
  const job = await createJob({
    invoiceId: null,
    orderId: null,
    dedupeKey: `TEST:${randomUUID()}`,
    paper: thermalPaper(settings.paper),
    printerId: printer.id,
    detail: "Testbon.",
  });
  return presentJob(await prisma.printJob.findUniqueOrThrow({ where: { id: job.id }, include: jobInclude }));
}

export async function latestPrintByInvoice(invoiceIds: string[]) {
  if (!invoiceIds.length) return {} as Record<string, { status: PrintJobStatus; statusLabel: string; lastError: string | null }>;
  try {
    await ensurePrintStorage();
    const jobs = await prisma.printJob.findMany({
      where: { invoiceId: { in: invoiceIds } },
      orderBy: { createdAt: "desc" },
      select: { invoiceId: true, status: true, lastError: true },
    });
    const map: Record<string, { status: PrintJobStatus; statusLabel: string; lastError: string | null }> = {};
    for (const job of jobs) {
      if (!job.invoiceId || map[job.invoiceId]) continue;
      map[job.invoiceId] = { status: job.status, statusLabel: PRINT_STATUS_LABEL[job.status], lastError: job.lastError };
    }
    return map;
  } catch {
    return {};
  }
}

export type PrintDb = PrismaClient;
