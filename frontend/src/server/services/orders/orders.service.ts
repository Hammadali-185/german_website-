import {
  activeDiscountPercent,
  assertChoiceSelection,
  canTransitionOrderStatus,
  customerStatusMessage,
  discountBaseCents,
  extraCountsTowardIncluded,
  orderCode,
  orderTotalCents,
  priceLine,
} from "@pizzablitz/shared";
import { Prisma, type OrderStatus } from "@prisma/client";
import type { z } from "zod";
import { randomUUID } from "node:crypto";
import { prisma } from "@/server/db/prisma";
import { schedulePublish } from "@/server/services/realtime/publish";
import { HttpError } from "@/server/utils/http";
import { hashToken, newToken } from "@/server/utils/password";
import { assertOrderAllowed } from "../delivery/delivery.service.js";
import { promisedAtFor } from "./promise.js";
import { quoteCoupon, reserveCoupon } from "../admin/coupons.service.js";
import { assertPaymentReady } from "../payments/payments.service.js";
import { cartItemSchema, orderSchema, quoteSchema } from "./orders.schema.js";
import { rememberOrderCustomer } from "../customers/customer-directory.js";
import { ensureOrderArchiveStorage } from "./order-archive-schema.js";
import { isQaIdempotencyKey, isQaNotes, QA_NOTES_PREFIX } from "./qa-order.js";
import {
  cancelPendingPrints,
  processCheckoutPrint,
  queueConfirmedPrint,
  recordConfirmedPrintIntent,
} from "../printing/print.service.js";
import { afterResponse } from "@/server/utils/after-response";
import { ensureDiscountStorage } from "../discounts/discount-schema.js";

type CartItem = z.infer<typeof cartItemSchema>;

export const orderInclude = {
  items: true,
  payment: {
    include: {
      events: { orderBy: { createdAt: "asc" as const } },
      verifiedByUser: { select: { id: true, email: true, firstName: true, lastName: true } },
    },
  },
  deliveryArea: true,
  statusEvents: { orderBy: { createdAt: "asc" as const } },
};

export function presentOrder<T extends { publicNumber: number; trackingTokenHash?: string | null }>(order: T) {
  const rest = { ...order };
  delete rest.trackingTokenHash;
  return { ...rest, orderCode: orderCode(order.publicNumber) };
}

const STAFF_PERCENTS = new Set([5, 10, 15, 20]);

function staffAdjustCents(value: number | undefined) {
  const cents = value ?? 0;
  if (!Number.isInteger(cents) || cents < -100000 || cents > 100000) return 0;
  if (cents !== 0 && Math.abs(cents) < 50) return 0;
  return cents;
}

export async function priceItems(items: CartItem[], options?: { allowStaffDiscount?: boolean }) {
  await ensureDiscountStorage();
  const variants = await prisma.productVariant.findMany({
    where: { id: { in: [...new Set(items.map((item) => item.variantId))] } },
    include: {
      product: true,
      choiceGroups: { include: { options: true } },
      extraPrices: { include: { extra: true } },
    },
  });
  const variantsById = new Map(variants.map((variant) => [variant.id, variant]));
  const lines = [];
  for (const item of items) {
    const variant = variantsById.get(item.variantId);
    if (!variant || variant.productId !== item.productId) {
      throw new HttpError(400, "Eine Produktvariante ist ungültig.", "PRODUCT");
    }
    if (!variant.product.available) {
      throw new HttpError(400, `${variant.product.name} ist derzeit nicht verfügbar.`, "UNAVAILABLE");
    }

    try {
      assertChoiceSelection(
        variant.choiceGroups.map((group) => ({
          name: group.name,
          required: group.required,
          optionIds: group.options.map((option) => option.id),
        })),
        item.choiceOptionIds,
      );
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : "Auswahl ungültig.", "CHOICE");
    }
    const selectedChoices = variant.choiceGroups.flatMap((group) =>
      group.options
        .filter((option) => item.choiceOptionIds.includes(option.id))
        .map((option) => ({ ...option, groupName: group.name })),
    );

    const extras = item.extraIds.map((extraId) => {
      const price = variant.extraPrices.find((entry) => entry.extraId === extraId);
      if (!price) throw new HttpError(400, "Eine Extrazutat gehört nicht zu dieser Größe.", "EXTRA");
      return price;
    });
    const staff = options?.allowStaffDiscount && STAFF_PERCENTS.has(item.discountPercent ?? 0) ? item.discountPercent ?? 0 : 0;
    const catalog = activeDiscountPercent(variant.product);
    const percent = staff > 0 ? staff : catalog;
    const originalBaseCents = variant.priceCents;
    const shared = {
      choices: selectedChoices.map((choice) => ({ priceCents: choice.priceCents })),
      extras: extras.map((extra) => ({
        priceCents: extra.priceCents,
        countsTowardIncluded: extraCountsTowardIncluded(extra.extra.name),
      })),
      includedExtraCount: variant.includedExtraCount,
      quantity: item.quantity,
    };
    const original = priceLine({ ...shared, basePriceCents: originalBaseCents });
    const discounted = staff > 0
      ? {
          ...original,
          unitPriceCents: discountBaseCents(original.unitPriceCents, staff),
          lineTotalCents: discountBaseCents(original.unitPriceCents, staff) * item.quantity,
        }
      : priceLine({ ...shared, basePriceCents: discountBaseCents(originalBaseCents, catalog) });
    const adjust = options?.allowStaffDiscount ? staffAdjustCents(item.staffPriceAdjustCents) : 0;
    const unitPriceCents = Math.max(0, discounted.unitPriceCents + adjust);
    const priced = { ...discounted, unitPriceCents, lineTotalCents: unitPriceCents * item.quantity };
    lines.push({
      variant,
      selectedChoices,
      extras,
      priced,
      original,
      discountPercent: percent,
      productDiscountCents: original.lineTotalCents - priced.lineTotalCents,
      quantity: item.quantity,
    });
  }
  const subtotalCents = orderTotalCents(
    lines.map((line) => line.priced.lineTotalCents),
    0,
  );
  const productDiscountCents = lines.reduce((sum, line) => sum + line.productDiscountCents, 0);
  return { lines, subtotalCents, productDiscountCents, originalSubtotalCents: subtotalCents + productDiscountCents };
}

export async function quoteOrder(input: z.infer<typeof quoteSchema>, options?: { allowStaffDiscount?: boolean }) {
  const priced = await priceItems(input.items, options);
  const allowance = await assertOrderAllowed({
    fulfillment: input.fulfillment,
    subtotalCents: priced.subtotalCents,
    deliveryAreaId: input.deliveryAreaId,
    postalCode: input.postalCode,
    latitude: input.latitude,
    longitude: input.longitude,
  });
  const deliveryFeeCents = allowance.decision.ok ? allowance.decision.deliveryFeeCents : 0;
  const coupon = await quoteCoupon(input.couponCode, priced.subtotalCents);
  const totalCents = priced.subtotalCents - coupon.discountCents + deliveryFeeCents;
  return {
    subtotalCents: priced.subtotalCents,
    originalSubtotalCents: priced.originalSubtotalCents,
    productDiscountCents: priced.productDiscountCents,
    discountCents: coupon.discountCents,
    couponCode: coupon.couponCode,
    couponSummary: coupon.couponSummary,
    deliveryFeeCents,
    distanceKm: allowance.distanceKm,
    totalCents,
    minimumOrderCents: allowance.decision.minimumOrderCents,
    lines: priced.lines.map((line) => ({
      name: line.variant.product.name,
      variantLabel: line.variant.label,
      quantity: line.quantity,
      unitPriceCents: line.priced.unitPriceCents,
      originalUnitPriceCents: line.original.unitPriceCents,
      discountPercent: line.discountPercent,
      productDiscountCents: line.productDiscountCents,
      lineTotalCents: line.priced.lineTotalCents,
    })),
  };
}

export async function createOrder(input: z.infer<typeof orderSchema>, userId?: string) {
  await ensureOrderArchiveStorage();
  if (input.fulfillment === "DELIVERY" && input.address.street.trim().length < 3) {
    throw new HttpError(400, "Bitte die Lieferstraße angeben.", "ADDRESS");
  }
  assertPaymentReady(input.paymentMethod);
  const qaOrder = isQaNotes(input.notes) || isQaIdempotencyKey(input.idempotencyKey);
  if (qaOrder && !isQaNotes(input.notes)) {
    input = { ...input, notes: `${QA_NOTES_PREFIX} ${input.notes}`.trim() };
  }
  const [priced, restaurant] = await Promise.all([
    priceItems(input.items, { allowStaffDiscount: input.source === "PHONE" || input.source === "WALK_IN" }),
    prisma.restaurant.findFirst(),
  ]);
  const latitude = input.address.latitude ?? input.latitude;
  const longitude = input.address.longitude ?? input.longitude;
  const allowance = await assertOrderAllowed({
    fulfillment: input.fulfillment,
    subtotalCents: priced.subtotalCents,
    deliveryAreaId: input.deliveryAreaId,
    postalCode: input.address.postalCode || input.postalCode,
    latitude,
    longitude,
  });
  if (!allowance.decision.ok) throw new HttpError(400, "Die Bestellung kann so nicht geliefert werden.", "DELIVERY");

  if (input.fulfillment === "PICKUP" && !restaurant) {
    throw new HttpError(503, "Restaurantdaten sind noch nicht geladen.", "NOT_READY");
  }
  const promisedAt = restaurant
    ? promisedAtFor({
        createdAt: new Date(),
        fulfillment: input.fulfillment,
        distanceKm: allowance.distanceKm,
        preparationMinutes: restaurant.preparationMinutes,
        deliveryMinutesPerKm: restaurant.deliveryMinutesPerKm,
      })
    : null;
  const trackingToken = newToken();

  try {
    // Keep the interactive transaction short: order + payment (+ coupon) only.
    // Notifications/outbox run after commit so Neon/PgBouncer cannot kill the write mid-flight (P2028).
    const order = await prisma.$transaction(
      async (tx) => {
        if (input.idempotencyKey) {
          const existing = await tx.order.findUnique({
            where: { idempotencyKey: input.idempotencyKey },
            select: { id: true },
          });
          if (existing) return tx.order.findUniqueOrThrow({ where: { id: existing.id }, include: orderInclude });
        }
        const coupon = input.couponCode?.trim()
          ? await reserveCoupon(tx, {
              code: input.couponCode,
              subtotalCents: priced.subtotalCents,
              userId,
              phone: input.customer.phone,
              email: input.customer.email,
            })
          : null;
        const discountCents = coupon?.discountCents ?? 0;
        const totalCents = priced.subtotalCents - discountCents + allowance.decision.deliveryFeeCents;
        if (totalCents < 0) throw new HttpError(400, "Der Gutschein macht die Bestellung ungültig.", "COUPON");

        return tx.order.create({
          data: {
            userId,
            idempotencyKey: input.idempotencyKey,
            trackingTokenHash: hashToken(trackingToken),
            fulfillment: input.fulfillment,
            customerFirstName: input.customer.firstName,
            customerLastName: input.customer.lastName,
            customerEmail: input.customer.email ? input.customer.email.toLowerCase() : null,
            customerPhone: input.customer.phone,
            street: input.fulfillment === "DELIVERY" ? [input.address.street.trim(), input.address.houseNumber?.trim() ?? ""].filter(Boolean).join(" ") : restaurant!.street,
            postalCode: input.fulfillment === "DELIVERY" ? input.address.postalCode : restaurant!.postalCode,
            city: input.fulfillment === "DELIVERY" ? input.address.city : restaurant!.city,
            latitude: input.fulfillment === "DELIVERY" ? latitude ?? null : restaurant!.latitude,
            longitude: input.fulfillment === "DELIVERY" ? longitude ?? null : restaurant!.longitude,
            distanceKm: allowance.distanceKm,
            deliveryAreaId: allowance.areaId,
            source: input.source ?? "WEBSITE",
            notes: input.notes,
            subtotalCents: priced.subtotalCents,
            discountCents,
            productDiscountCents: priced.productDiscountCents,
            couponCode: coupon?.couponCode ?? null,
            couponSummary: coupon?.couponSummary ?? null,
            deliveryFeeCents: allowance.decision.deliveryFeeCents,
            totalCents,
            minimumOrderCents: allowance.decision.minimumOrderCents,
            promisedAt,
            items: {
              create: priced.lines.map((line, index) => ({
                sku: line.variant.product.sku,
                productName: line.variant.product.name,
                variantLabel: line.variant.label,
                variantDetail: line.variant.detail,
                unitPriceCents: line.priced.unitPriceCents,
                originalUnitPriceCents: line.original.unitPriceCents,
                discountPercent: line.discountPercent,
                productDiscountCents: line.productDiscountCents,
                quantity: line.quantity,
                lineTotalCents: line.priced.lineTotalCents,
                customizationJson: {
                  ...(input.items[index]?.note?.trim() ? { note: input.items[index].note.trim() } : {}),
                  choices: line.selectedChoices.map((choice) => ({
                    group: choice.groupName,
                    label: choice.label,
                    priceCents: choice.priceCents,
                  })),
                  extras: (() => {
                    let freeUsed = 0;
                    return line.extras.map((extra) => {
                      const counts = extraCountsTowardIncluded(extra.extra.name);
                      const included = counts && freeUsed < line.variant.includedExtraCount;
                      if (included) freeUsed += 1;
                      return {
                        name: extra.extra.name,
                        priceCents: extra.priceCents,
                        included,
                      };
                    });
                  })(),
                },
              })),
            },
            payment: {
              create: {
                method: input.paymentMethod,
                status: input.paymentMethod === "PAYPAL" ? "PENDING" : "UNPAID",
              },
            },
            ...(coupon
              ? {
                  couponRedemption: {
                    create: {
                      couponId: coupon.couponId,
                      codeSnapshot: coupon.couponCode,
                      summary: coupon.couponSummary,
                      discountCents: coupon.discountCents,
                      customerKey: coupon.customerKey,
                    },
                  },
                }
              : {}),
            statusEvents: { create: { status: "PENDING" } },
          },
          include: orderInclude,
        });
      },
      { maxWait: 10_000, timeout: 20_000 },
    );

    const duplicate = Boolean(input.idempotencyKey && order.trackingTokenHash !== hashToken(trackingToken));
    const quickPhoneOrder = (input.source === "PHONE" || input.source === "WALK_IN") && input.customer.firstName.trim() === "000000";
    if (!duplicate) {
      if (!quickPhoneOrder) {
        await rememberOrderCustomer(order.id, {
          firstName: order.customerFirstName,
          lastName: order.customerLastName,
          phone: order.customerPhone,
          email: order.customerEmail,
          userId,
          street: input.fulfillment === "DELIVERY" ? input.address.street : "",
          houseNumber: input.fulfillment === "DELIVERY" ? input.address.houseNumber : "",
          extra: input.fulfillment === "DELIVERY" ? input.address.extra : "",
          postalCode: input.fulfillment === "DELIVERY" ? input.address.postalCode : "",
          city: input.fulfillment === "DELIVERY" ? input.address.city : "",
          latitude: input.fulfillment === "DELIVERY" ? latitude ?? null : null,
          longitude: input.fulfillment === "DELIVERY" ? longitude ?? null : null,
        });
      }
      const code = orderCode(order.publicNumber);
      const adminNotification = prisma.notification
        .create({
          data: {
            audience: "ADMIN",
            orderId: order.id,
            title: qaOrder ? `QA-Bestellung ${code}` : `Neue Bestellung ${code}`,
            body: qaOrder
              ? `[PB-QA] Testdaten — nicht zubereiten · ${order.customerFirstName} ${order.customerLastName}`
              : `${order.customerFirstName} ${order.customerLastName} · ${order.customerPhone}`,
          },
        })
        .catch((error) => console.warn("[order] admin notification", error instanceof Error ? error.message : "failed"));
      const customerNotification =
        userId && !qaOrder
          ? prisma.notification
              .create({
                data: {
                  audience: "CUSTOMER",
                  userId,
                  orderId: order.id,
                  title: `Bestellung ${code}`,
                  body: customerStatusMessage("PENDING", order.fulfillment),
                },
              })
              .catch((error) => console.warn("[order] customer notification", error instanceof Error ? error.message : "failed"))
          : null;
      const outbox = prisma.realtimeOutbox
        .create({
          data: {
            type: "order.created",
            payload: JSON.parse(JSON.stringify({ eventId: randomUUID(), order: presentOrder(order), qa: qaOrder })),
          },
        })
        .catch((error) => console.warn("[order] outbox", error instanceof Error ? error.message : "failed"));
      await Promise.all([adminNotification, customerNotification, outbox]);
      schedulePublish();
    }
    // The owner's printer runs without the admin portal. A repeated checkout does not print again.
    // Only the intent is written before responding; invoice + bon job follow after the response.
    const printIntent = await recordConfirmedPrintIntent(order.id).catch((error) => {
      console.warn("[print] order", error instanceof Error ? error.message : "failed");
      return null;
    });
    if (printIntent && !printIntent.skipped) {
      await afterResponse(() =>
        processCheckoutPrint(order.id).catch((error) => {
          console.warn("[print] order", error instanceof Error ? error.message : "failed");
        }),
      );
    }
    return { ...presentOrder(order), trackingToken: duplicate ? undefined : trackingToken, qa: qaOrder };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" && input.idempotencyKey) {
      const existing = await prisma.order.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        include: orderInclude,
      });
      if (existing) {
        await queueConfirmedPrint(existing.id).catch((printError) => {
          console.warn("[print] order", printError instanceof Error ? printError.message : "failed");
        });
        return { ...presentOrder(existing), trackingToken: undefined };
      }
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2028") {
      throw new HttpError(
        503,
        "Die Bestellung konnte gerade nicht gespeichert werden. Bitte erneut versuchen.",
        "DB_TIMEOUT",
      );
    }
    throw error;
  }
}

export async function collectCashPayment(orderId: string) {
  const updated = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { payment: true } });
    if (!order || !order.payment) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
    if (order.payment.method !== "CASH") throw new HttpError(409, "Nur Barzahlung kann hier als kassiert markiert werden.", "CASH_ONLY");
    if (order.status === "REJECTED" || order.status === "CANCELLED") {
      throw new HttpError(409, "Abgelehnte oder stornierte Bestellungen werden nicht kassiert.", "ORDER_CLOSED");
    }
    if (order.payment.status !== "PAID") {
      const collected = await tx.payment.updateMany({
        where: {
          id: order.payment.id,
          status: { not: "PAID" },
          order: { status: { notIn: ["REJECTED", "CANCELLED"] } },
        },
        data: { status: "PAID", paidAt: new Date() },
      });
      if (collected.count === 1) {
        // Bump Order.updatedAt so timestamp polling detects payment changes.
        await tx.order.update({ where: { id: order.id }, data: { updatedAt: new Date() } });
        await tx.realtimeOutbox.create({
          data: {
            type: "order.payment",
            payload: {
              eventId: randomUUID(),
              orderId: order.id,
              status: order.status,
              fulfillment: order.fulfillment,
              publicNumber: order.publicNumber,
              paymentStatus: "PAID",
            },
          },
        });
      }
    }
    const current = await tx.order.findUnique({ where: { id: orderId }, include: orderInclude });
    if (!current?.payment) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
    if (current.status === "REJECTED" || current.status === "CANCELLED" || current.payment.status !== "PAID") {
      throw new HttpError(409, "Abgelehnte oder stornierte Bestellungen werden nicht kassiert.", "ORDER_CLOSED");
    }
    return current;
  });
  schedulePublish();
  const { syncInvoicePayment } = await import("../invoices/invoice.service.js");
  await syncInvoicePayment(orderId);
  return presentOrder(updated);
}

export async function updateOrderStatus(orderId: string, status: OrderStatus) {
  const existing = await prisma.order.findUnique({ where: { id: orderId } });
  if (!existing) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
  if (existing.status === status) {
    const current = await prisma.order.findUnique({ where: { id: orderId }, include: orderInclude });
    if (!current) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
    await settleInvoice(orderId, status);
    await queueConfirmedPrint(orderId).catch((error) => {
      console.warn("[print] confirm", error instanceof Error ? error.message : "failed");
    });
    return presentOrder(current);
  }
  if (!canTransitionOrderStatus(existing.status, status)) {
    throw new HttpError(409, "Dieser Statuswechsel ist nicht erlaubt.", "STATUS");
  }

  const order = await prisma.$transaction(async (tx) => {
    const updated = await tx.order.update({
      where: { id: orderId },
      data: {
        status,
        statusEvents: { create: { status } },
      },
      include: orderInclude,
    });
    if (existing.userId) {
      await tx.notification.create({
        data: {
          audience: "CUSTOMER",
          userId: existing.userId,
          orderId: updated.id,
          title: `Bestellung ${orderCode(updated.publicNumber)}`,
          body: customerStatusMessage(status, updated.fulfillment),
        },
      });
    }
    await tx.realtimeOutbox.create({
      data: {
        type: "order.status",
        payload: {
          eventId: randomUUID(),
          orderId: updated.id,
          userId: updated.userId,
          status: updated.status,
          fulfillment: updated.fulfillment,
          publicNumber: updated.publicNumber,
        },
      },
    });
    return updated;
  });
  schedulePublish();
  await settleInvoice(order.id, status);
  await queueConfirmedPrint(order.id).catch((error) => {
    console.warn("[print] confirm", error instanceof Error ? error.message : "failed");
  });
  return presentOrder(order);
}

async function settleInvoice(orderId: string, status: OrderStatus) {
  const { creditInvoiceForOrder, issueInvoiceForOrder, syncInvoicePayment } = await import("../invoices/invoice.service.js");
  if (status === "CANCELLED" || status === "REJECTED") {
    await creditInvoiceForOrder(orderId);
    await cancelPendingPrints(orderId).catch(() => undefined);
  }
  else if ((["ACCEPTED", "PREPARING", "READY_FOR_PICKUP", "OUT_FOR_DELIVERY", "COMPLETED"] as OrderStatus[]).includes(status)) {
    await issueInvoiceForOrder(orderId);
  }
  await syncInvoicePayment(orderId);
}

/** Removes orders and the invoices, payments, and print rows that would otherwise block the delete. */
export async function deleteAdminOrders(ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return { deleted: 0 };
  return prisma.$transaction(async (tx) => {
    const existing = await tx.order.findMany({ where: { id: { in: unique } }, select: { id: true } });
    const found = existing.map((order) => order.id);
    if (!found.length) return { deleted: 0 };
    await tx.printJob.deleteMany({
      where: { OR: [{ orderId: { in: found } }, { invoice: { orderId: { in: found } } }] },
    });
    await tx.invoiceEvent.deleteMany({ where: { invoice: { orderId: { in: found } } } });
    await tx.invoiceItem.deleteMany({ where: { invoice: { orderId: { in: found } } } });
    await tx.invoice.deleteMany({ where: { orderId: { in: found } } });
    await tx.notification.deleteMany({ where: { orderId: { in: found } } });
    await tx.orderStatusEvent.deleteMany({ where: { orderId: { in: found } } });
    await tx.orderItem.deleteMany({ where: { orderId: { in: found } } });
    await tx.paymentEvent.deleteMany({ where: { payment: { orderId: { in: found } } } });
    await tx.payment.deleteMany({ where: { orderId: { in: found } } });
    await tx.couponRedemption.deleteMany({ where: { orderId: { in: found } } });
    await tx.printIntent.deleteMany({ where: { orderId: { in: found } } });
    const result = await tx.order.deleteMany({ where: { id: { in: found } } });
    return { deleted: result.count };
  }, { timeout: 60_000 });
}

export async function deleteAllAdminOrders() {
  const orders = await prisma.order.findMany({ select: { id: true } });
  return deleteAdminOrders(orders.map((order) => order.id));
}

export async function getOwnOrder(userId: string, orderId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: orderInclude,
  });
  if (!order) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
  return presentOrder(order);
}

export async function listOwnOrders(userId: string) {
  const orders = await prisma.order.findMany({
    where: { userId },
    include: orderInclude,
    orderBy: { createdAt: "desc" },
  });
  return orders.map((order) => presentOrder(order));
}

export async function getOrderByTrackingToken(token: string) {
  const order = await prisma.order.findUnique({
    where: { trackingTokenHash: hashToken(token) },
    include: orderInclude,
  });
  if (!order) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
  return presentOrder(order);
}
