import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";
import { hashToken } from "@/server/utils/password";
import { orderInclude, presentOrder } from "@/server/services/orders/orders.service";
import { withPaypalPresentation } from "@/server/services/payments/paypal-manual.service";

const OVERLAP_MS = 2000;

function parseCursor(since: string | null, sinceId: string | null) {
  if (!since) {
    return { sinceDate: new Date(0), sinceId: "" };
  }
  const sinceDate = new Date(since);
  if (Number.isNaN(sinceDate.getTime())) {
    throw new HttpError(400, "Ungültiger Synchronisationszeitstempel.", "SYNC");
  }
  return { sinceDate: new Date(sinceDate.getTime() - OVERLAP_MS), sinceId: sinceId ?? "" };
}

export async function syncAdminOrders(input: {
  since: string | null;
  sinceId: string | null;
  limit?: number;
}) {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 100);
  const { sinceDate, sinceId } = parseCursor(input.since, input.sinceId);

  // Cursor on Order.updatedAt + id. Payment changes must bump Order.updatedAt (cash collect / status paths do).
  const rows = await prisma.order.findMany({
    where: {
      OR: [
        { updatedAt: { gt: sinceDate } },
        ...(sinceId ? [{ AND: [{ updatedAt: sinceDate }, { id: { gt: sinceId } }] }] : []),
      ],
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: limit,
    include: orderInclude,
  });

  const last = rows[rows.length - 1];
  return {
    items: rows.map((order) => withPaypalPresentation(presentOrder(order))),
    nextSince: last ? last.updatedAt.toISOString() : input.since,
    nextSinceId: last ? last.id : input.sinceId,
    serverTime: new Date().toISOString(),
  };
}

export async function syncTrackedOrder(token: string, since: string | null, sinceId: string | null) {
  const order = await prisma.order.findFirst({
    where: { trackingTokenHash: hashToken(token) },
    include: orderInclude,
  });
  if (!order) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");

  if (!since) {
    return {
      item: withPaypalPresentation(presentOrder(order)),
      nextSince: order.updatedAt.toISOString(),
      nextSinceId: order.id,
      changed: true,
      serverTime: new Date().toISOString(),
    };
  }

  const { sinceDate } = parseCursor(since, sinceId);
  const changed = order.updatedAt.getTime() > sinceDate.getTime();

  return {
    item: changed ? withPaypalPresentation(presentOrder(order)) : null,
    nextSince: order.updatedAt.toISOString(),
    nextSinceId: order.id,
    changed,
    serverTime: new Date().toISOString(),
  };
}
