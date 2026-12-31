import { z } from "zod";
import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";
import { listAdminNotifications, markAdminNotificationsRead } from "@/server/services/orders/notifications.service";
import { markPaypalPaymentFailed, verifyPaypalPayment, withPaypalPresentation } from "@/server/services/payments/paypal-manual.service";
import { collectCashPayment, createOrder, deleteAdminOrders, presentOrder, quoteOrder, updateOrderStatus } from "@/server/services/orders/orders.service";
import { orderSchema, quoteSchema } from "@/server/services/orders/orders.schema";
import { ensureOrderArchiveStorage } from "@/server/services/orders/order-archive-schema";
import { getAnalytics } from "@/server/services/admin/analytics.service";
import { couponRedemptions, deleteUnusedCoupon, listCoupons, normalizeCouponCode, rethrowCouponWrite } from "@/server/services/admin/coupons.service";
import { activeOrderIds, getAdminOrder, listAdminOrders, listDeliveries, type DeliveryQueue } from "@/server/services/admin/order-query";
import {
  archiveOrder,
  archiveOrderDetail,
  archiveOrderPage,
  archiveOrdersByIds,
  archiveUnlocked,
  assertArchiveAccess,
  permanentlyDeleteAllArchived,
  permanentlyDeleteArchived,
  unlockArchive,
} from "@/server/services/admin/archive.service";
import { directoryHistory, saveDirectoryCustomer, searchDirectory, searchDirectoryAddresses, updateDirectoryCustomer } from "@/server/services/customers/customer-directory";
import { searchStaffProducts, staffProduct } from "@/server/services/admin/phone-catalog";
import { getReport, reportCsv } from "@/server/services/admin/reports.service";
import { invalidateRestaurantHoursCache } from "@/server/services/restaurant/restaurant.service";
import { systemStatus } from "@/server/services/admin/system.service";
import {
  assertVariantBelongsToProduct,
  cleanImageUrl,
  deleteCategory,
  listCategories,
  listExtras,
  listProducts,
  listVariants,
  renameExtra,
  updateVariant,
} from "@/server/services/admin/catalog.service";
import { customerOrders, listCustomers } from "@/server/services/admin/customers.service";
import { renderInvoicePdf } from "@/server/services/invoices/invoice-pdf";
import {
  createPrintAgent,
  latestPrintByInvoice,
  printingOverview,
  queueTestPage,
  printOrder,
  reprintInvoice,
  retryPrintJob,
  revokeOfflinePrintAgents,
  revokePrintAgent,
  rotatePrintAgent,
  updatePrintSettings,
} from "@/server/services/printing/print.service";
import { approvePrintPairing, listPendingPrintPairings } from "@/server/services/printing/pairing.service";
import { applyDiscount, discountOverview, previewDiscount } from "@/server/services/discounts/discount.service";
import {
  getInvoice,
  getInvoiceSettings,
  issueInvoiceByReference,
  listInvoices,
  updateInvoiceSettings,
} from "@/server/services/invoices/invoice.service";

export type AdminResult = {
  status?: number;
  body: unknown;
  headers?: Record<string, string>;
  archiveCookie?: { token: string; maxAge: number } | null;
};

const statusSchema = z.object({
  status: z.enum([
    "PENDING",
    "ACCEPTED",
    "REJECTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "READY_FOR_PICKUP",
    "COMPLETED",
    "CANCELLED",
  ]),
});

const productSchema = z.object({
  categoryId: z.string().min(1),
  sku: z.string().trim().min(1),
  name: z.string().trim().min(1),
  description: z.string().default(""),
  image: z.string().trim().max(500).nullable().optional(),
  allergenCodes: z.string().default(""),
  available: z.boolean().default(true),
  isOffer: z.boolean().default(false),
  variants: z
    .array(
      z.object({
        id: z.string().optional(),
        label: z.string().trim().min(1),
        detail: z.string().default(""),
        priceCents: z.number().int().nonnegative(),
        includedExtraCount: z.number().int().nonnegative().default(0),
      }),
    )
    .min(1),
});

const analyticsQuery = z.object({
  preset: z.enum(["today", "7d", "30d", "month", "custom"]).default("today"),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  granularity: z.enum(["day", "week", "month"]).default("day"),
});

const pageQuery = z.object({
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

const orderListQuery = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.enum(["PENDING", "ACCEPTED", "REJECTED", "PREPARING", "OUT_FOR_DELIVERY", "READY_FOR_PICKUP", "COMPLETED", "CANCELLED"]).optional(),
  fulfillment: z.enum(["DELIVERY", "PICKUP"]).optional(),
  source: z.enum(["WEBSITE", "PHONE", "WALK_IN"]).optional(),
  paymentMethod: z.enum(["CASH", "PAYPAL", "CARD", "SOFORT"]).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sort: z.enum(["newest", "oldest"]).default("newest"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

const couponBody = z.object({
  code: z.string().trim().min(3).max(32),
  type: z.enum(["PERCENT", "FIXED"]),
  percentOff: z.number().int().min(1).max(100).nullable().optional(),
  amountOffCents: z.number().int().positive().nullable().optional(),
  minimumSubtotalCents: z.number().int().nonnegative().default(0),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  active: z.boolean().default(true),
  maxRedemptions: z.number().int().positive().nullable().optional(),
  perCustomerLimit: z.number().int().positive().nullable().optional(),
});

function berlinDayStart(now = new Date()) {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const guess = new Date(`${date}T00:00:00Z`);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Europe/Berlin",
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(guess)
      .map((part) => [part.type, part.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return new Date(guess.getTime() - (asUtc - guess.getTime()));
}

function couponData(body: z.infer<typeof couponBody>) {
  if (body.type === "PERCENT" && body.percentOff == null) throw new HttpError(400, "Der Prozentsatz fehlt.", "COUPON");
  if (body.type === "FIXED" && body.amountOffCents == null) throw new HttpError(400, "Der Festbetrag fehlt.", "COUPON");
  return {
    code: normalizeCouponCode(body.code),
    type: body.type,
    percentOff: body.type === "PERCENT" ? body.percentOff ?? null : null,
    amountOffCents: body.type === "FIXED" ? body.amountOffCents ?? null : null,
    minimumSubtotalCents: body.minimumSubtotalCents,
    startsAt: body.startsAt ? new Date(body.startsAt) : null,
    endsAt: body.endsAt ? new Date(body.endsAt) : null,
    active: body.active,
    maxRedemptions: body.maxRedemptions ?? null,
    perCustomerLimit: body.perCustomerLimit ?? null,
  };
}

function queryObject(url: URL) {
  return Object.fromEntries(url.searchParams.entries());
}

export async function handleAdminRequest(input: {
  method: string;
  path: string[];
  url: URL;
  body: unknown;
  adminUserId: string;
  clientKey?: string;
}): Promise<AdminResult> {
  const { method, path, url, body, adminUserId } = input;
  await ensureOrderArchiveStorage();
  const q = queryObject(url);
  const join = path.join("/");

  if (method === "GET" && join === "stats") {
    const start = berlinDayStart();
    // Exclude isolated QA audit orders from business KPIs (notes / idempotency markers).
    const notQa = {
      archivedAt: null,
      AND: [
        { NOT: { notes: { startsWith: "[PB-QA]" } } },
        { NOT: { idempotencyKey: { startsWith: "pb-qa-" } } },
      ],
    };
    const [totalOrders, pendingOrders, completedOrders, todayOrders, recent] = await Promise.all([
      prisma.order.count({ where: notQa }),
      prisma.order.count({ where: { status: "PENDING", ...notQa } }),
      prisma.order.count({ where: { status: "COMPLETED", ...notQa } }),
      prisma.order.findMany({
        where: { createdAt: { gte: start }, status: { notIn: ["REJECTED", "CANCELLED"] }, ...notQa },
        select: { totalCents: true },
      }),
      prisma.order.findMany({ where: notQa, orderBy: { createdAt: "desc" }, take: 8, include: { payment: true } }),
    ]);
    return {
      body: {
        totalOrders,
        pendingOrders,
        completedOrders,
        dailySalesCents: todayOrders.reduce((sum, order) => sum + order.totalCents, 0),
        recent: recent.map((order) => presentOrder(order)),
      },
    };
  }

  if (method === "GET" && join === "reports") return { body: await getReport(analyticsQuery.parse(q)) };
  if (method === "GET" && join === "reports.csv") {
    const file = await reportCsv(analyticsQuery.parse(q));
    return {
      body: file.body,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${file.filename}"`,
        "x-content-type-options": "nosniff",
      },
    };
  }
  if (method === "GET" && join === "system") return { body: systemStatus() };
  if (method === "GET" && join === "analytics") return { body: await getAnalytics(analyticsQuery.parse(q)) };

  if (method === "GET" && join === "coupons") return { body: await listCoupons(pageQuery.parse(q)) };
  if (method === "POST" && join === "coupons") {
    try {
      return { status: 201, body: await prisma.coupon.create({ data: couponData(couponBody.parse(body)) }) };
    } catch (error) {
      rethrowCouponWrite(error);
    }
  }
  if (method === "PATCH" && path[0] === "coupons" && path.length === 2) {
    try {
      return { body: await prisma.coupon.update({ where: { id: path[1] }, data: couponData(couponBody.parse(body)) }) };
    } catch (error) {
      rethrowCouponWrite(error);
    }
  }
  if (method === "DELETE" && path[0] === "coupons" && path.length === 2) {
    return { body: await deleteUnusedCoupon(path[1]) };
  }
  if (method === "GET" && path[0] === "coupons" && path[2] === "redemptions") {
    const query = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(50).default(20),
      })
      .parse(q);
    return { body: await couponRedemptions(path[1], query.page, query.pageSize) };
  }

  if (method === "GET" && join === "orders") return { body: await listAdminOrders(orderListQuery.parse(q)) };
  if (method === "GET" && path[0] === "orders" && path.length === 2) {
    return { body: withPaypalPresentation(await getAdminOrder(path[1])) };
  }
  if (method === "GET" && join === "deliveries") {
    const query = orderListQuery
      .omit({ fulfillment: true, status: true })
      .extend({
        queue: z.enum(["all", "pending", "active", "completed", "rejected", "cancelled"]).default("all"),
      })
      .parse(q);
    return { body: await listDeliveries({ ...query, queue: query.queue as DeliveryQueue }) };
  }
  if (method === "PATCH" && path[0] === "orders" && path.length === 2) {
    const parsed = statusSchema.parse(body);
    return { body: withPaypalPresentation(await updateOrderStatus(path[1], parsed.status)) };
  }
  if (method === "POST" && path[0] === "orders" && path[2] === "print" && path.length === 3) {
    const parsed = z.object({ target: z.enum(["receipt", "invoice"]) }).parse(body);
    return { status: 201, body: await printOrder(path[1]!, parsed.target) };
  }
  if (method === "POST" && path[0] === "orders" && path[2] === "payment") {
    z.object({ collected: z.literal(true) }).parse(body);
    return { body: withPaypalPresentation(await collectCashPayment(path[1])) };
  }
  if (method === "DELETE" && join === "orders/qa") {
    // Cleanup only isolated QA audit orders created during testing.
    const qaOrders = await prisma.order.findMany({
      where: {
        OR: [{ notes: { startsWith: "[PB-QA]" } }, { idempotencyKey: { startsWith: "pb-qa-" } }],
      },
      select: { id: true },
    });
    const deleted = await deleteAdminOrders(qaOrders.map((order) => order.id));
    return { body: { ok: true, deleted: deleted.deleted } };
  }
  if (method === "DELETE" && join === "orders") {
    const parsed = orderListQuery.parse({ ...q, page: "1", pageSize: "20" });
    const ids = await activeOrderIds(parsed);
    const archived = await archiveOrdersByIds(ids, adminUserId, "Alle löschen: in das geschützte Archiv verschoben.");
    return { body: { ok: true, archived: archived.archived } };
  }
  if (method === "DELETE" && path[0] === "orders" && path.length === 2) {
    const archived = await archiveOrder(path[1]!, adminUserId, "Aus der Auftragsliste ins Archiv verschoben.");
    return { body: { ok: true, archived: archived.archived } };
  }
  if (method === "GET" && join === "archive/session") {
    return { body: { unlocked: await archiveUnlocked(adminUserId) } };
  }
  if (method === "POST" && join === "archive/unlock") {
    const parsed = z.object({ password: z.string().min(1).max(200) }).parse(body);
    const session = await unlockArchive(adminUserId, parsed.password, input.clientKey ?? `archive-fail:${adminUserId}`);
    return { body: { unlocked: true }, archiveCookie: { token: session.token, maxAge: session.maxAge } };
  }
  if (method === "POST" && join === "archive/lock") {
    return { body: { unlocked: false }, archiveCookie: null };
  }
  if (method === "GET" && join === "archive/orders") {
    return { body: await archiveOrderPage(adminUserId, orderListQuery.parse(q)) };
  }
  if (method === "GET" && path[0] === "archive" && path[1] === "orders" && path.length === 3) {
    return { body: await archiveOrderDetail(adminUserId, path[2]!) };
  }
  if (method === "DELETE" && path[0] === "archive" && path[1] === "orders" && path.length === 3) {
    await assertArchiveAccess(adminUserId);
    z.object({ confirm: z.literal(true) }).parse(body);
    return { body: await permanentlyDeleteArchived([path[2]!], adminUserId) };
  }
  if (method === "POST" && join === "archive/orders/purge") {
    await assertArchiveAccess(adminUserId);
    const parsed = z.object({ ids: z.array(z.string().min(1)).max(200).optional(), phrase: z.string().optional(), confirm: z.literal(true) }).parse(body);
    if (parsed.phrase) return { body: await permanentlyDeleteAllArchived(adminUserId, parsed.phrase) };
    return { body: await permanentlyDeleteArchived(parsed.ids ?? [], adminUserId) };
  }
  if (method === "GET" && join === "directory/search") {
    return { body: { items: await searchDirectory(String(q.q ?? "")) } };
  }
  if (method === "GET" && join === "directory/addresses") {
    return { body: { items: await searchDirectoryAddresses(String(q.q ?? "")) } };
  }
  if (method === "POST" && join === "directory") {
    const parsed = z.object({
      id: z.string().min(1).optional(),
      firstName: z.string().trim().min(1),
      lastName: z.string().trim().min(1),
      phone: z.string().trim().min(6).max(30),
      email: z.string().trim().max(200).optional().default(""),
      street: z.string().trim().optional().default(""),
      houseNumber: z.string().trim().max(20).optional().default(""),
      extra: z.string().trim().max(120).optional().default(""),
      postalCode: z.string().trim().optional().default(""),
      city: z.string().trim().optional().default(""),
      latitude: z.number().gte(-90).lte(90).optional().nullable(),
      longitude: z.number().gte(-180).lte(180).optional().nullable(),
    }).parse(body);
    return { status: 201, body: await saveDirectoryCustomer(parsed) };
  }
  if (method === "PATCH" && path[0] === "directory" && path.length === 2) {
    const parsed = z.object({
      firstName: z.string().trim().min(1),
      lastName: z.string().trim().min(1),
      phone: z.string().trim().min(6).max(30),
      email: z.string().trim().max(200).optional().default(""),
    }).parse(body);
    return { body: await updateDirectoryCustomer(path[1]!, parsed) };
  }
  if (method === "GET" && path[0] === "directory" && path[2] === "orders" && path.length === 3) {
    return { body: await directoryHistory(path[1]!) };
  }
  if (method === "GET" && join === "phone-orders/products") {
    return { body: await searchStaffProducts(String(q.q ?? "")) };
  }
  if (method === "GET" && path[0] === "phone-orders" && path[1] === "products" && path.length === 3) {
    return { body: await staffProduct(path[2]!) };
  }
  if (method === "POST" && join === "phone-orders/quote") {
    return { body: await quoteOrder(quoteSchema.parse(body), { allowStaffDiscount: true }) };
  }
  if (method === "POST" && join === "phone-orders") {
    const parsed = orderSchema.parse(body);
    if (parsed.source !== "PHONE" && parsed.source !== "WALK_IN") {
      throw new HttpError(400, "Die Bestellquelle muss Telefon oder Vor-Ort sein.", "SOURCE");
    }
    return { status: 201, body: withPaypalPresentation(await createOrder(parsed)) };
  }
  if (method === "POST" && path[0] === "orders" && path[2] === "paypal" && path[3] === "verify") {
    z.object({ verified: z.literal(true) }).parse(body);
    return { body: withPaypalPresentation(await verifyPaypalPayment(path[1], adminUserId)) };
  }
  if (method === "POST" && path[0] === "orders" && path[2] === "paypal" && path[3] === "fail") {
    z.object({ failed: z.literal(true) }).parse(body);
    return { body: withPaypalPresentation(await markPaypalPaymentFailed(path[1], adminUserId)) };
  }

  if (method === "GET" && join === "notifications") return { body: await listAdminNotifications() };
  if (method === "POST" && join === "notifications/read") {
    const parsed = z.object({ ids: z.array(z.string().min(1)).max(50).optional() }).parse(body ?? {});
    return { body: await markAdminNotificationsRead(parsed.ids) };
  }

  if (method === "GET" && join === "products") {
    const query = pageQuery
      .extend({
        categoryId: z.string().min(1).optional(),
        available: z.enum(["true", "false"]).optional(),
        isOffer: z.enum(["true", "false"]).optional(),
      })
      .parse(q);
    return {
      body: await listProducts({
        ...query,
        available: query.available == null ? undefined : query.available === "true",
        isOffer: query.isOffer == null ? undefined : query.isOffer === "true",
      }),
    };
  }
  if (method === "POST" && join === "products") {
    const parsed = productSchema.parse(body);
    const product = await prisma.product.create({
      data: {
        categoryId: parsed.categoryId,
        sku: parsed.sku,
        name: parsed.name,
        description: parsed.description,
        image: cleanImageUrl(parsed.image),
        allergenCodes: parsed.allergenCodes,
        available: parsed.available,
        isOffer: parsed.isOffer,
        variants: {
          create: parsed.variants.map((variant, index) => ({
            sourcePriceId: `manual-${index + 1}`,
            label: variant.label,
            detail: variant.detail,
            priceCents: variant.priceCents,
            includedExtraCount: variant.includedExtraCount,
            sortOrder: index,
          })),
        },
      },
      include: { variants: true },
    });
    return { status: 201, body: product };
  }
  if (method === "PATCH" && path[0] === "products" && path.length === 2) {
    const parsed = productSchema.parse(body);
    const existing = await prisma.product.findUnique({ where: { id: path[1] }, include: { variants: true } });
    if (!existing) throw new HttpError(404, "Produkt nicht gefunden.", "NOT_FOUND");
    const product = await prisma.product.update({
      where: { id: existing.id },
      data: {
        categoryId: parsed.categoryId,
        sku: parsed.sku,
        name: parsed.name,
        description: parsed.description,
        ...(parsed.image === undefined ? {} : { image: cleanImageUrl(parsed.image) }),
        allergenCodes: parsed.allergenCodes,
        available: parsed.available,
        isOffer: parsed.isOffer,
      },
    });
    for (const [index, variant] of parsed.variants.entries()) {
      if (variant.id) {
        assertVariantBelongsToProduct(
          existing.variants.map((entry) => entry.id),
          variant.id,
        );
        await prisma.productVariant.update({
          where: { id: variant.id },
          data: {
            label: variant.label,
            detail: variant.detail,
            priceCents: variant.priceCents,
            includedExtraCount: variant.includedExtraCount,
            sortOrder: index,
          },
        });
      } else {
        await prisma.productVariant.create({
          data: {
            productId: product.id,
            sourcePriceId: `manual-${Date.now()}-${index}`,
            label: variant.label,
            detail: variant.detail,
            priceCents: variant.priceCents,
            includedExtraCount: variant.includedExtraCount,
            sortOrder: index,
          },
        });
      }
    }
    return { body: await prisma.product.findUnique({ where: { id: product.id }, include: { variants: true, category: true } }) };
  }
  if (method === "DELETE" && path[0] === "products" && path.length === 2) {
    const existing = await prisma.product.findUnique({ where: { id: path[1] } });
    if (!existing) throw new HttpError(404, "Produkt nicht gefunden.", "NOT_FOUND");
    await prisma.product.delete({ where: { id: existing.id } });
    return { body: { ok: true } };
  }

  if (method === "GET" && join === "categories") return { body: await listCategories(pageQuery.parse(q)) };
  if (method === "POST" && join === "categories") {
    const parsed = z.object({ name: z.string().trim().min(1), slug: z.string().trim().min(1) }).parse(body);
    const count = await prisma.category.count();
    return { status: 201, body: await prisma.category.create({ data: { ...parsed, sortOrder: count } }) };
  }
  if (method === "PATCH" && path[0] === "categories" && path.length === 2) {
    const parsed = z.object({ name: z.string().trim().min(1) }).parse(body);
    return { body: await prisma.category.update({ where: { id: path[1] }, data: parsed }) };
  }
  if (method === "DELETE" && path[0] === "categories" && path.length === 2) {
    return { body: await deleteCategory(path[1]) };
  }

  if (method === "GET" && join === "variants") return { body: await listVariants(pageQuery.parse(q)) };
  if (method === "PATCH" && path[0] === "variants" && path.length === 2) {
    const parsed = z
      .object({
        label: z.string().trim().min(1).optional(),
        detail: z.string().optional(),
        priceCents: z.number().int().nonnegative().optional(),
      })
      .parse(body);
    return { body: await updateVariant(path[1], parsed) };
  }
  if (method === "PATCH" && path[0] === "variants" && path[2] === "extras") {
    const parsed = z.object({ extras: z.array(z.object({ extraId: z.string(), priceCents: z.number().int().nonnegative() })) }).parse(body);
    const variant = await prisma.productVariant.findUnique({ where: { id: path[1] } });
    if (!variant) throw new HttpError(404, "Variante nicht gefunden.", "NOT_FOUND");
    await prisma.variantExtra.deleteMany({ where: { variantId: variant.id } });
    if (parsed.extras.length) {
      await prisma.variantExtra.createMany({
        data: parsed.extras.map((extra) => ({ variantId: variant.id, extraId: extra.extraId, priceCents: extra.priceCents })),
      });
    }
    return { body: { ok: true } };
  }

  if (method === "GET" && join === "extras") return { body: await listExtras(pageQuery.parse(q)) };
  if (method === "POST" && join === "extras") {
    const parsed = z.object({ name: z.string().trim().min(1), sourceExtraId: z.string().trim().min(1) }).parse(body);
    return { status: 201, body: await prisma.extra.create({ data: parsed }) };
  }
  if (method === "PATCH" && path[0] === "extras" && path.length === 2) {
    const parsed = z.object({ name: z.string().trim().min(1).max(120) }).parse(body);
    return { body: await renameExtra(path[1], parsed.name) };
  }

  if (method === "GET" && join === "customers") {
    const query = pageQuery.extend({ sort: z.enum(["latest", "oldest", "spending", "orders", "name"]).default("latest") }).parse(q);
    return { body: await listCustomers(query) };
  }
  if (method === "GET" && path[0] === "customers" && path[2] === "orders") {
    const query = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(50).default(20),
      })
      .parse(q);
    return { body: await customerOrders(path[1], query.page, query.pageSize) };
  }

  if (method === "PATCH" && path[0] === "areas" && path.length === 2) {
    const parsed = z
      .object({
        minimumOrderCents: z.number().int().nonnegative(),
        deliveryFeeCents: z.number().int().nonnegative().nullable(),
        active: z.boolean(),
      })
      .parse(body);
    return { body: await prisma.deliveryArea.update({ where: { id: path[1] }, data: parsed }) };
  }

  const openingTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Uhrzeit muss HH:MM sein.");
  if (method === "PATCH" && path[0] === "hours" && path.length === 2) {
    const parsed = z.object({ opens: openingTimeSchema, closes: openingTimeSchema }).parse(body);
    const hours = await prisma.openingHours.update({ where: { id: path[1] }, data: parsed });
    invalidateRestaurantHoursCache();
    return { body: hours };
  }

  if (method === "PATCH" && join === "restaurant") {
    const parsed = z
      .object({
        holidayMode: z.boolean(),
        pickupMinimumCents: z.number().int().nonnegative(),
        preparationMinutes: z.number().int().min(0).max(240).nullable().optional(),
        deliveryMinutesPerKm: z.number().int().min(0).max(120).nullable().optional(),
      })
      .parse(body);
    const restaurant = await prisma.restaurant.findFirst();
    if (!restaurant) throw new HttpError(503, "Restaurantdaten fehlen.", "NOT_READY");
    const updated = await prisma.restaurant.update({ where: { id: restaurant.id }, data: parsed });
    invalidateRestaurantHoursCache();
    return { body: updated };
  }

  if (method === "PATCH" && path[0] === "promotions" && path.length === 2) {
    const parsed = z
      .object({
        title: z.string().trim().min(1),
        body: z.string().trim().min(1),
        active: z.boolean(),
        phoneOnly: z.boolean(),
        minimumOrderCents: z.number().int().nonnegative().nullable(),
      })
      .parse(body);
    return { body: await prisma.promotion.update({ where: { slug: path[1] }, data: parsed }) };
  }

  if (method === "GET" && join === "messages") {
    return { body: await prisma.contactMessage.findMany({ orderBy: { createdAt: "desc" }, take: 100 }) };
  }

  if (path[0] === "discounts") {
    if (method === "GET" && path.length === 1) {
      const filters = z
        .object({
          q: z.string().optional(),
          categoryId: z.string().optional(),
          status: z.enum(["", "active", "none", "scheduled", "expired"]).optional(),
          percent: z.coerce.number().int().optional(),
          page: z.coerce.number().int().min(1).default(1),
          pageSize: z.coerce.number().int().min(1).max(100).default(20),
        })
        .parse(q);
      return { body: await discountOverview(filters, filters.page, filters.pageSize) };
    }
    if (method === "POST" && (join === "discounts/preview" || join === "discounts/apply")) {
      const action = z
        .object({
          productIds: z.array(z.string()).optional(),
          categoryId: z.string().optional(),
          all: z.boolean().optional(),
          matching: z.boolean().optional(),
          filters: z
            .object({
              q: z.string().optional(),
              categoryId: z.string().optional(),
              status: z.enum(["", "active", "none", "scheduled", "expired"]).optional(),
              percent: z.number().int().nullable().optional(),
            })
            .optional(),
          percent: z.number().int().nullable(),
          startsAt: z.string().nullable().optional(),
          endsAt: z.string().nullable().optional(),
        })
        .parse(body);
      if (join === "discounts/preview") return { body: await previewDiscount(action) };
      return { body: await applyDiscount(action) };
    }
  }

  if (path[0] === "printing") {
    if (method === "GET" && path.length === 1) {
      const [overview, pendingPairings] = await Promise.all([printingOverview(), listPendingPrintPairings()]);
      return { body: { ...overview, pendingPairings } };
    }
    if (method === "PATCH" && join === "printing/settings") {
      const parsed = z
        .object({
          autoPrint: z.boolean().optional(),
          defaultPrinterId: z.string().nullable().optional(),
          paper: z.enum(["ROLL_80", "ROLL_58"]).optional(),
          printerModel: z.enum(["VRETTI_V330M", "ESCPOS_GENERIC", "WINDOWS_DRIVER"]).optional(),
          receiptHeader: z.string().trim().max(80).optional(),
        })
        .parse(body);
      return { body: await updatePrintSettings(parsed) };
    }
    if (method === "POST" && join === "printing/pairing/approve") {
      const parsed = z.object({ pairingCode: z.string().trim().min(6).max(20) }).parse(body);
      return { body: await approvePrintPairing(parsed.pairingCode) };
    }
    if (method === "POST" && join === "printing/agents") {
      const parsed = z.object({ name: z.string().trim().min(1).max(80) }).parse(body);
      return { status: 201, body: await createPrintAgent(parsed.name) };
    }
    if (method === "POST" && path.length === 4 && path[1] === "agents" && path[3] === "rotate") {
      return { body: await rotatePrintAgent(path[2]!) };
    }
    if (method === "POST" && path.length === 4 && path[1] === "agents" && path[3] === "revoke") {
      return { body: await revokePrintAgent(path[2]!) };
    }
    if (method === "POST" && join === "printing/agents/revoke-offline") {
      return { body: await revokeOfflinePrintAgents() };
    }
    if (method === "POST" && join === "printing/test") {
      const parsed = z.object({ printerId: z.string().min(1) }).parse(body);
      return { status: 201, body: await queueTestPage(parsed.printerId) };
    }
    if (method === "POST" && join === "printing/reprint") {
      const parsed = z.object({ invoiceId: z.string().min(1) }).parse(body);
      return { status: 201, body: await reprintInvoice(parsed.invoiceId) };
    }
    if (method === "POST" && path.length === 4 && path[1] === "jobs" && path[3] === "retry") {
      return { body: await retryPrintJob(path[2]!) };
    }
    throw new HttpError(404, "API-Route nicht gefunden.", "NOT_FOUND");
  }

  if (path[0] === "invoices") {
    if (method === "GET" && path.length === 1) {
      const parsed = z
        .object({
          q: z.string().optional(),
          paymentStatus: z.enum(["UNPAID", "NOT_CONFIGURED", "PENDING", "PAID", "FAILED"]).optional(),
          paymentMethod: z.enum(["CASH", "PAYPAL", "CARD", "SOFORT"]).optional(),
          invoiceStatus: z.enum(["ISSUED", "CANCELLED"]).optional(),
          kind: z.enum(["INVOICE", "CREDIT_NOTE"]).optional(),
          from: z.string().optional(),
          to: z.string().optional(),
          sort: z.enum(["newest", "oldest", "total", "number", "customer"]).default("newest"),
          page: z.coerce.number().int().min(1).default(1),
          pageSize: z.coerce.number().int().min(1).max(50).default(20),
        })
        .parse(q);
      const listed = await listInvoices(parsed);
      const printStatus = await latestPrintByInvoice(listed.items.map((invoice) => invoice.id));
      return { body: { ...listed, items: listed.items.map((invoice) => ({ ...invoice, printStatus: printStatus[invoice.id] ?? null })) } };
    }
    if (method === "GET" && join === "invoices/settings") return { body: await getInvoiceSettings() };
    if (method === "PATCH" && join === "invoices/settings") {
      const parsed = z
        .object({
          legalName: z.string().trim().max(160),
          tradeName: z.string().trim().max(160),
          street: z.string().trim().max(160),
          postalCode: z.string().trim().max(20),
          city: z.string().trim().max(80),
          country: z.string().trim().max(80),
          phone: z.string().trim().max(40),
          email: z.string().trim().max(160),
          vatId: z.string().trim().max(40),
          taxNumber: z.string().trim().max(40),
          logoUrl: z.string().trim().max(500),
          prefix: z.string().trim().min(1).max(12),
          footerText: z.string().trim().max(1000),
          paymentTerms: z.string().trim().max(500),
        })
        .parse(body);
      return { body: await updateInvoiceSettings(parsed) };
    }
    if (method === "POST" && join === "invoices/issue") {
      const parsed = z.object({ reference: z.string().trim().min(1).max(80) }).parse(body);
      return { status: 201, body: await issueInvoiceByReference(parsed.reference) };
    }
    if (method === "GET" && path.length === 2) return { body: await getInvoice(path[1]) };
    if (method === "GET" && path.length === 3 && path[2] === "pdf") {
      const invoice = await getInvoice(path[1]);
      const pdf = await renderInvoicePdf(invoice);
      return {
        body: pdf.toString("base64"),
        headers: {
          "content-type": "application/pdf",
          "content-disposition": `attachment; filename="${invoice.number}.pdf"`,
          "x-content-type-options": "nosniff",
        },
      };
    }
    if (method === "POST" && path.length === 3 && path[2] === "collect-cash") {
      const invoice = await getInvoice(path[1]);
      if (invoice.kind !== "INVOICE" || invoice.status !== "ISSUED") {
        throw new HttpError(409, "Diese Rechnung kann nicht kassiert werden.", "INVOICE_CLOSED");
      }
      if (invoice.paymentMethod !== "CASH") {
        throw new HttpError(409, "Nur Barzahlungen können hier als kassiert markiert werden.", "CASH_ONLY");
      }
      return { body: withPaypalPresentation(await collectCashPayment(invoice.orderId)) };
    }
  }

  throw new HttpError(404, "Admin-Route nicht gefunden.", "NOT_FOUND");
}
