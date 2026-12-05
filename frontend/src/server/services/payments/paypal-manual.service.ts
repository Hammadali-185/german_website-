import { orderCode } from "@pizzablitz/shared";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";
import { hashToken } from "@/server/utils/password";
import { schedulePublish } from "@/server/services/realtime/publish";
import { orderInclude, presentOrder } from "../orders/orders.service.js";
import {
  paypalConfiguredPaymentLink,
  paypalManualInstructions,
  paypalMeUsername,
  paypalReceiverEmail,
} from "./payments.service.js";

export const paypalTransactionIdSchema = {
  min: 8,
  max: 64,
  pattern: /^[A-Za-z0-9][A-Za-z0-9-]{6,62}[A-Za-z0-9]$/,
};

export function normalizePaypalTransactionId(raw: string) {
  return raw.trim().replace(/\s+/g, "");
}

export function assertValidPaypalTransactionId(raw: string) {
  const value = normalizePaypalTransactionId(raw);
  if (
    value.length < paypalTransactionIdSchema.min ||
    value.length > paypalTransactionIdSchema.max ||
    !paypalTransactionIdSchema.pattern.test(value)
  ) {
    throw new HttpError(
      400,
      "Bitte eine gültige PayPal-Transaktions-ID angeben (8–64 Zeichen, Buchstaben, Zahlen und Bindestriche).",
      "PAYPAL_REFERENCE",
    );
  }
  return value;
}

function assertPaypalConfigured() {
  if (!paypalReceiverEmail() && !paypalMeUsername() && !paypalConfiguredPaymentLink()) {
    throw new HttpError(503, "PayPal ist nicht konfiguriert.", "PAYMENT_NOT_CONFIGURED");
  }
}

export async function submitPaypalTransactionId(input: { trackingToken: string; transactionId: string }) {
  assertPaypalConfigured();
  const transactionId = assertValidPaypalTransactionId(input.transactionId);

  try {
    const updated = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { trackingTokenHash: hashToken(input.trackingToken) },
        include: { payment: true },
      });
      if (!order?.payment) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
      if (order.payment.method !== "PAYPAL") {
        throw new HttpError(409, "Diese Bestellung ist keine PayPal-Zahlung.", "PAYPAL_ONLY");
      }
      if (order.status === "REJECTED" || order.status === "CANCELLED") {
        throw new HttpError(409, "Abgelehnte oder stornierte Bestellungen nehmen keine Zahlungsangaben mehr an.", "ORDER_CLOSED");
      }
      if (order.payment.status === "PAID") {
        throw new HttpError(409, "Diese Bestellung ist bereits als bezahlt markiert.", "ALREADY_PAID");
      }
      if (order.payment.status === "FAILED") {
        throw new HttpError(409, "Diese PayPal-Zahlung wurde als fehlgeschlagen markiert. Bitte das Restaurant kontaktieren.", "PAYMENT_FAILED");
      }
      if (order.payment.providerReference === transactionId) {
        return order.id;
      }

      const clash = await tx.payment.findFirst({
        where: {
          providerReference: transactionId,
          NOT: { id: order.payment.id },
        },
        select: { id: true },
      });
      if (clash) {
        throw new HttpError(409, "Diese Transaktions-ID ist bereits einer anderen Bestellung zugeordnet.", "REFERENCE_TAKEN");
      }

      const changed = await tx.payment.updateMany({
        where: {
          id: order.payment.id,
          method: "PAYPAL",
          status: { in: ["PENDING", "UNPAID"] },
        },
        data: {
          providerReference: transactionId,
          referenceSubmittedAt: new Date(),
          status: "PENDING",
        },
      });
      if (changed.count !== 1) {
        throw new HttpError(409, "Die Transaktions-ID konnte nicht gespeichert werden.", "PAYMENT_CONFLICT");
      }

      await tx.paymentEvent.create({
        data: {
          paymentId: order.payment.id,
          type: "REFERENCE_SUBMITTED",
          actorRole: "CUSTOMER",
          detail: `Transaktions-ID hinterlegt (${transactionId.slice(0, 4)}…${transactionId.slice(-4)})`,
        },
      });
      await tx.notification.create({
        data: {
          audience: "ADMIN",
          orderId: order.id,
          title: `PayPal-Angabe zu Bestellung ${orderCode(order.publicNumber)}`,
          body: "Kunde hat eine PayPal-Transaktions-ID gemeldet. Bitte in PayPal prüfen und erst dann als bezahlt markieren.",
        },
      });
      await tx.realtimeOutbox.create({
        data: {
          type: "order.payment",
          payload: {
            eventId: randomUUID(),
            orderId: order.id,
            userId: order.userId,
            status: order.status,
            fulfillment: order.fulfillment,
            publicNumber: order.publicNumber,
            paymentStatus: "PENDING",
          },
        },
      });
      return order.id;
    });

    schedulePublish();
    const current = await prisma.order.findUnique({ where: { id: updated }, include: orderInclude });
    if (!current) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
    return withPaypalPresentation(presentOrder(current));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new HttpError(409, "Diese Transaktions-ID ist bereits einer anderen Bestellung zugeordnet.", "REFERENCE_TAKEN");
    }
    throw error;
  }
}

export async function verifyPaypalPayment(orderId: string, adminUserId: string) {
  assertPaypalConfigured();
  const updated = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { payment: true } });
    if (!order?.payment) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
    if (order.payment.method !== "PAYPAL") {
      throw new HttpError(409, "Nur PayPal-Zahlungen können hier bestätigt werden.", "PAYPAL_ONLY");
    }
    if (order.status === "REJECTED" || order.status === "CANCELLED") {
      throw new HttpError(409, "Abgelehnte oder stornierte Bestellungen werden nicht als bezahlt markiert.", "ORDER_CLOSED");
    }
    if (!order.payment.providerReference) {
      throw new HttpError(409, "Es liegt noch keine Transaktions-ID vom Kunden vor.", "REFERENCE_REQUIRED");
    }
    if (order.payment.status === "PAID") {
      return order.id;
    }

    const verifiedAt = new Date();
    const collected = await tx.payment.updateMany({
      where: {
        id: order.payment.id,
        method: "PAYPAL",
        status: { not: "PAID" },
        providerReference: { not: null },
        order: { status: { notIn: ["REJECTED", "CANCELLED"] } },
      },
      data: {
        status: "PAID",
        paidAt: verifiedAt,
        verifiedAt,
        verifiedByUserId: adminUserId,
      },
    });
    if (collected.count === 1) {
      await tx.paymentEvent.create({
        data: {
          paymentId: order.payment.id,
          type: "VERIFIED",
          actorRole: "ADMIN",
          actorUserId: adminUserId,
          detail: "Manuell in PayPal geprüft und als bezahlt markiert.",
        },
      });
      await tx.realtimeOutbox.create({
        data: {
          type: "order.payment",
          payload: {
            eventId: randomUUID(),
            orderId: order.id,
            userId: order.userId,
            status: order.status,
            fulfillment: order.fulfillment,
            publicNumber: order.publicNumber,
            paymentStatus: "PAID",
          },
        },
      });
    }

    const current = await tx.order.findUnique({ where: { id: orderId }, include: { payment: true } });
    if (!current?.payment || current.payment.status !== "PAID") {
      throw new HttpError(409, "Die PayPal-Zahlung konnte nicht bestätigt werden.", "PAYMENT_CONFLICT");
    }
    return orderId;
  });

  schedulePublish();
  const { syncInvoicePayment } = await import("../invoices/invoice.service.js");
  await syncInvoicePayment(updated);
  const current = await prisma.order.findUnique({ where: { id: updated }, include: orderInclude });
  if (!current) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
  return withPaypalPresentation(presentOrder(current));
}

export async function markPaypalPaymentFailed(orderId: string, adminUserId: string) {
  assertPaypalConfigured();
  const updated = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { payment: true } });
    if (!order?.payment) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
    if (order.payment.method !== "PAYPAL") {
      throw new HttpError(409, "Nur PayPal-Zahlungen können hier als fehlgeschlagen markiert werden.", "PAYPAL_ONLY");
    }
    if (order.payment.status === "PAID") {
      throw new HttpError(409, "Eine bereits bestätigte Zahlung kann nicht als fehlgeschlagen markiert werden.", "ALREADY_PAID");
    }
    if (order.payment.status === "FAILED") {
      return order.id;
    }

    const changed = await tx.payment.updateMany({
      where: {
        id: order.payment.id,
        method: "PAYPAL",
        status: { notIn: ["PAID", "FAILED"] },
      },
      data: { status: "FAILED" },
    });
    if (changed.count === 1) {
      await tx.paymentEvent.create({
        data: {
          paymentId: order.payment.id,
          type: "MARKED_FAILED",
          actorRole: "ADMIN",
          actorUserId: adminUserId,
          detail: "PayPal-Zahlung manuell als fehlgeschlagen markiert.",
        },
      });
      await tx.realtimeOutbox.create({
        data: {
          type: "order.payment",
          payload: {
            eventId: randomUUID(),
            orderId: order.id,
            userId: order.userId,
            status: order.status,
            fulfillment: order.fulfillment,
            publicNumber: order.publicNumber,
            paymentStatus: "FAILED",
          },
        },
      });
    }

    const current = await tx.order.findUnique({ where: { id: orderId }, include: { payment: true } });
    if (!current?.payment || current.payment.status !== "FAILED") {
      throw new HttpError(409, "Der Fehlstatus konnte nicht gesetzt werden.", "PAYMENT_CONFLICT");
    }
    return orderId;
  });

  schedulePublish();
  const { syncInvoicePayment } = await import("../invoices/invoice.service.js");
  await syncInvoicePayment(updated);
  const current = await prisma.order.findUnique({ where: { id: updated }, include: orderInclude });
  if (!current) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
  return withPaypalPresentation(presentOrder(current));
}

export function withPaypalPresentation<T extends { totalCents: number; payment?: { method: string; status: string; providerReference?: string | null; referenceSubmittedAt?: Date | string | null; verifiedAt?: Date | string | null; paidAt?: Date | string | null; verifiedByUser?: { id: string; email: string; firstName: string; lastName: string } | null; events?: { id: string; type: string; actorRole: string; actorUserId: string | null; detail: string | null; createdAt: Date | string }[] } | null }>(
  order: T,
) {
  if (order.payment?.method !== "PAYPAL") return order;
  try {
    return {
      ...order,
      paypalPayment: {
        ...paypalManualInstructions(order.totalCents),
        status: order.payment.status,
        transactionId: order.payment.providerReference ?? null,
        referenceSubmittedAt: order.payment.referenceSubmittedAt ?? null,
        verifiedAt: order.payment.verifiedAt ?? null,
        paidAt: order.payment.paidAt ?? null,
        verifiedBy: order.payment.verifiedByUser
          ? {
              id: order.payment.verifiedByUser.id,
              email: order.payment.verifiedByUser.email,
              name: `${order.payment.verifiedByUser.firstName} ${order.payment.verifiedByUser.lastName}`.trim(),
            }
          : null,
        events: order.payment.events ?? [],
      },
    };
  } catch {
    return order;
  }
}
