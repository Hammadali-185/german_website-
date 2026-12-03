import { z } from "zod";
import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";
import { listAdminNotifications, markAdminNotificationsRead } from "@/server/services/orders/notifications.service";
import { markPaypalPaymentFailed, verifyPaypalPayment, withPaypalPresentation } from "@/server/services/payments/paypal-manual.service";
import { collectCashPayment, presentOrder, updateOrderStatus } from "@/server/services/orders/orders.service";
import { getAnalytics } from "@/server/services/admin/analytics.service";
import { couponRedemptions, deleteUnusedCoupon, listCoupons, normalizeCouponCode, rethrowCouponWrite } from "@/server/services/admin/coupons.service";
import { getAdminOrder, listAdminOrders, listDeliveries, type DeliveryQueue } from "@/server/services/admin/order-query";
import { getReport, reportCsv } from "@/server/services/admin/reports.service";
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

export type AdminResult = {
  status?: number;
  body: unknown;
  headers?: Record<string, string>;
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
}): Promise<AdminResult> {
  const { method, path, url, body, adminUserId } = input;
  const q = queryObject(url);
  const join = path.join("/");

  if (method === "GET" && join === "stats") {
    const start = berlinDayStart();
    const [totalOrders, pendingOrders, completedOrders, todayOrders, recent] = await Promise.all([
      prisma.order.count(),
      prisma.order.count({ where: { status: "PENDING" } }),
      prisma.order.count({ where: { status: "COMPLETED" } }),
      prisma.order.findMany({
        where: { createdAt: { gte: start }, status: { notIn: ["REJECTED", "CANCELLED"] } },
        select: { totalCents: true },
      }),
      prisma.order.findMany({ orderBy: { createdAt: "desc" }, take: 8, include: { payment: true } }),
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
  if (method === "POST" && path[0] === "orders" && path[2] === "payment") {
    z.object({ collected: z.literal(true) }).parse(body);
    return { body: withPaypalPresentation(await collectCashPayment(path[1])) };
  }
  if (method === "POST" && path[0] === "orders" && path[2] === "paypal" && path[3] === "verify") {
    z.object({ verified: z.literal(true) }).parse(body);
    throw new HttpError(503, "PayPal ist derzeit nicht verfügbar.", "PAYMENT_NOT_CONFIGURED");
  }
  if (method === "POST" && path[0] === "orders" && path[2] === "paypal" && path[3] === "fail") {
    z.object({ failed: z.literal(true) }).parse(body);
    throw new HttpError(503, "PayPal ist derzeit nicht verfügbar.", "PAYMENT_NOT_CONFIGURED");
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
    return { body: await prisma.openingHours.update({ where: { id: path[1] }, data: parsed }) };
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
    return { body: await prisma.restaurant.update({ where: { id: restaurant.id }, data: parsed }) };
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

  void adminUserId;
  void verifyPaypalPayment;
  void markPaypalPaymentFailed;
  throw new HttpError(404, "Admin-Route nicht gefunden.", "NOT_FOUND");
}
