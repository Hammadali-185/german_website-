import { createHash, timingSafeEqual } from "node:crypto";
import { prisma } from "@/server/db/prisma";
import { ARCHIVE_COOKIE, readCookie } from "@/server/auth/cookies";
import { consumeRateLimit } from "@/server/middleware/rateLimit";
import { HttpError } from "@/server/utils/http";
import { newToken, hashToken } from "@/server/utils/password";
import { ensureOrderArchiveStorage } from "../orders/order-archive-schema.js";
import { deleteAdminOrders, orderInclude, presentOrder } from "../orders/orders.service.js";
import { listArchiveOrders, type OrderListQuery } from "./order-query.js";

export const ARCHIVE_MAX_AGE_SECONDS = 60 * 60 * 2;
export const PURGE_ALL_PHRASE = "DELETE ALL ARCHIVED ORDERS";

const archiveInclude = {
  ...orderInclude,
  invoices: {
    select: { id: true, number: true, kind: true, status: true, totalCents: true, paymentStatus: true, issuedAt: true },
    orderBy: { issuedAt: "asc" as const },
  },
  archivedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
};

function archivePassword() {
  const value = process.env.ARCHIVE_ACCESS_PASSWORD?.trim() ?? "";
  if (value.length < 8) {
    throw new HttpError(503, "Das Archiv ist noch nicht konfiguriert.", "ARCHIVE_NOT_CONFIGURED");
  }
  return value;
}

function sameSecret(input: string, expected: string) {
  const left = createHash("sha256").update(input).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

export async function unlockArchive(userId: string, password: string, rateKey: string) {
  await ensureOrderArchiveStorage();
  const expected = archivePassword();
  if (!sameSecret(password, expected)) {
    await consumeRateLimit({ key: rateKey, limit: 5, windowMs: 15 * 60 * 1000 });
    throw new HttpError(401, "Das Archiv-Passwort ist falsch.", "ARCHIVE_LOCKED");
  }
  const token = newToken();
  const expiresAt = new Date(Date.now() + ARCHIVE_MAX_AGE_SECONDS * 1000);
  await prisma.archiveSession.create({
    data: { userId, tokenHash: hashToken(token), expiresAt },
  });
  return { token, maxAge: ARCHIVE_MAX_AGE_SECONDS };
}

export async function archiveUnlocked(userId: string) {
  await ensureOrderArchiveStorage();
  const token = await readCookie(ARCHIVE_COOKIE);
  if (!token) return false;
  const session = await prisma.archiveSession.findUnique({ where: { tokenHash: hashToken(token) } });
  return Boolean(session && session.userId === userId && session.expiresAt.getTime() >= Date.now());
}

export async function assertArchiveAccess(userId: string) {
  if (!(await archiveUnlocked(userId))) {
    throw new HttpError(401, "Archiv-Anmeldung erforderlich.", "ARCHIVE_LOCKED");
  }
}

async function audit(action: string, actorUserId: string, detail: string, order?: { id: string; publicNumber: number }) {
  await prisma.archiveAudit.create({
    data: {
      action,
      actorUserId,
      orderId: order?.id,
      orderPublicNumber: order?.publicNumber,
      detail,
    },
  });
}

export async function archiveOrder(id: string, actorUserId: string, reason: string) {
  await ensureOrderArchiveStorage();
  const order = await prisma.order.findUnique({ where: { id }, select: { id: true, publicNumber: true, archivedAt: true } });
  if (!order || order.archivedAt) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
  await prisma.order.update({
    where: { id },
    data: { archivedAt: new Date(), archivedByUserId: actorUserId, archiveReason: reason.slice(0, 200) },
  });
  await audit("ARCHIVE", actorUserId, reason, order);
  return { archived: 1 };
}

export async function archiveOrdersByIds(ids: string[], actorUserId: string, reason: string) {
  await ensureOrderArchiveStorage();
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return { archived: 0 };
  const result = await prisma.order.updateMany({
    where: { id: { in: unique }, archivedAt: null },
    data: { archivedAt: new Date(), archivedByUserId: actorUserId, archiveReason: reason.slice(0, 200) },
  });
  await audit("ARCHIVE_ALL", actorUserId, `${result.count} Bestellungen archiviert. ${reason}`);
  return { archived: result.count };
}

async function assertArchivedIds(ids: string[]) {
  const rows = await prisma.order.findMany({
    where: { id: { in: ids } },
    select: { id: true, publicNumber: true, archivedAt: true },
  });
  if (rows.length !== ids.length || rows.some((row) => !row.archivedAt)) {
    throw new HttpError(400, "Nur archivierte Bestellungen können endgültig gelöscht werden.", "NOT_ARCHIVED");
  }
  return rows;
}

/**
 * Pending jobs are cancelled before the row is removed so the printer app cannot claim them.
 * A job already being processed blocks the delete until Windows has finished with it.
 */
async function cancelPrintsThenDelete(ids: string[]) {
  const busy = await prisma.printJob.count({ where: { orderId: { in: ids }, status: "PROCESSING" } });
  if (busy) {
    throw new HttpError(409, "Ein Bon wird gerade gedruckt. Bitte kurz warten und dann erneut endgültig löschen.", "PRINT_IN_PROGRESS");
  }
  await prisma.printJob.updateMany({
    where: { orderId: { in: ids }, status: "PENDING" },
    data: { status: "FAILED", lastError: "Storniert: Bestellung wurde endgültig aus dem Archiv gelöscht." },
  });
  return deleteAdminOrders(ids);
}

export async function permanentlyDeleteArchived(ids: string[], actorUserId: string) {
  await ensureOrderArchiveStorage();
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return { deleted: 0 };
  const rows = await assertArchivedIds(unique);
  const result = await cancelPrintsThenDelete(unique);
  await audit("PERMANENT_DELETE", actorUserId, `${result.deleted} archivierte Bestellungen endgültig gelöscht.`, rows.length === 1 ? rows[0] : undefined);
  return result;
}

export async function permanentlyDeleteAllArchived(actorUserId: string, phrase: string) {
  if (phrase !== PURGE_ALL_PHRASE) {
    throw new HttpError(400, "Bitte den Bestätigungssatz genau eingeben.", "CONFIRM");
  }
  await ensureOrderArchiveStorage();
  const rows = await prisma.order.findMany({ where: { archivedAt: { not: null } }, select: { id: true } });
  const result = await permanentlyDeleteArchived(rows.map((row) => row.id), actorUserId);
  await audit("PERMANENT_DELETE_ALL", actorUserId, `${result.deleted} archivierte Bestellungen endgültig gelöscht.`);
  return result;
}

export async function archiveOrderPage(userId: string, query: OrderListQuery) {
  await assertArchiveAccess(userId);
  return listArchiveOrders(query);
}

export async function archiveOrderDetail(userId: string, id: string) {
  await assertArchiveAccess(userId);
  await ensureOrderArchiveStorage();
  const order = await prisma.order.findUnique({ where: { id }, include: archiveInclude });
  if (!order?.archivedAt) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
  return presentOrder(order);
}
