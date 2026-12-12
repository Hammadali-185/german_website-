import { z } from "zod";
import { NextResponse, type NextRequest } from "next/server";
import type { User } from "@prisma/client";
import { clearArchiveCookie, clearSessionCookie, ensureCsrfOnResponse, readCookie, SESSION_COOKIE, setArchiveCookie, setSessionCookie } from "@/server/auth/cookies";
import { assertAdmin, assertUser } from "@/server/auth/session";
import { prisma } from "@/server/db/prisma";
import { json } from "@/server/http/respond";
import { clientKey, consumeRateLimit } from "@/server/middleware/rateLimit";
import { handleAdminRequest } from "@/server/services/admin/admin-http";
import { ensureOrderArchiveStorage } from "@/server/services/orders/order-archive-schema";
import {
  addressSchema,
  loginSchema,
  profileSchema,
  publicUser,
  registerSchema,
} from "@/server/services/authentication/auth.schema";
import {
  createAddress,
  deleteAddress,
  listAddresses,
  loginUser,
  logoutUser,
  registerUser,
  updateProfile,
} from "@/server/services/authentication/auth.service";
import { checkDelivery, listDeliveryAreas } from "@/server/services/delivery/delivery.service";
import { suggestAddresses } from "@/server/services/delivery/geocode.service";
import {
  listCustomerNotifications,
  markCustomerNotificationsRead,
} from "@/server/services/orders/notifications.service";
import { syncAdminOrders, syncTrackedOrder } from "@/server/services/orders/order-sync";
import { contactSchema, orderSchema, quoteSchema } from "@/server/services/orders/orders.schema";
import {
  createOrder,
  getOrderByTrackingToken,
  getOwnOrder,
  listOwnOrders,
  quoteOrder,
} from "@/server/services/orders/orders.service";
import { paymentMethods } from "@/server/services/payments/payments.service";
import { withPaypalPresentation } from "@/server/services/payments/paypal-manual.service";
import { getProduct, listCategories, listProducts } from "@/server/services/products/products.service";
import { getLegal, getRestaurant } from "@/server/services/restaurant/restaurant.service";
import { HttpError } from "@/server/utils/http";

export type DispatchContext = {
  req: NextRequest;
  path: string[];
  user: User | null;
};

function joinPath(path: string[]) {
  return path.join("/");
}

const productQuerySchema = z.object({
  category: z.string().optional(),
  offers: z.enum(["true", "false"]).optional(),
  full: z.enum(["true", "false"]).optional(),
  q: z.string().optional(),
});

const deliveryCheckSchema = z.object({
  postalCode: z.string().trim().regex(/^\d{5}$/, "Bitte eine fünfstellige Postleitzahl eingeben."),
  city: z.string().trim().optional(),
  locality: z.string().trim().optional(),
  district: z.string().trim().optional(),
  subtotalCents: z.number().int().nonnegative().optional(),
});

const notificationReadSchema = z.object({
  ids: z.array(z.string().min(1)).max(50).optional(),
});

const syncQuerySchema = z.object({
  since: z.string().optional(),
  sinceId: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/**
 * Single dispatcher for all `/api/*` handlers.
 * Keeps Hobby-plan serverless function count at 1 for the API surface.
 */
export async function dispatchApi({ req, path, user }: DispatchContext): Promise<NextResponse> {
  const method = req.method.toUpperCase();
  const join = joinPath(path);
  const q = () => Object.fromEntries(req.nextUrl.searchParams);

  if (method === "GET" && join === "health") {
    const { healthResponse } = await import("@/server/http/health-response");
    return healthResponse(req);
  }

  if (path[0] === "admin" || path[0] === "orders" || path[0] === "print-agent") {
    await ensureOrderArchiveStorage();
  }

  if (method === "GET" && join === "auth/csrf") {
    const rotate = req.nextUrl.searchParams.get("rotate") === "1";
    const res = NextResponse.json({ csrfToken: "pending" });
    const csrfToken = await ensureCsrfOnResponse(res, { rotate });
    return NextResponse.json({ csrfToken }, { headers: res.headers });
  }

  if (method === "POST" && join === "auth/register") {
    await consumeRateLimit({ key: clientKey(req, "auth"), limit: 20, windowMs: 15 * 60 * 1000 });
    const result = await registerUser(registerSchema.parse(await req.json()));
    const res = NextResponse.json({ user: result.user }, { status: 201 });
    setSessionCookie(res, result.token);
    return res;
  }

  if (method === "POST" && join === "auth/login") {
    await consumeRateLimit({ key: clientKey(req, "auth"), limit: 20, windowMs: 15 * 60 * 1000 });
    const body = loginSchema.parse(await req.json());
    const result = await loginUser(body.email, body.password);
    const res = NextResponse.json({ user: result.user });
    setSessionCookie(res, result.token);
    return res;
  }

  if (method === "POST" && join === "auth/logout") {
    await logoutUser(await readCookie(SESSION_COOKIE));
    const res = NextResponse.json({ ok: true });
    clearSessionCookie(res);
    return res;
  }

  if (method === "GET" && join === "auth/me") {
    return json({ user: user ? publicUser(user) : null });
  }

  if (method === "PATCH" && join === "auth/me") {
    const current = assertUser(user);
    return json(await updateProfile(current.id, profileSchema.parse(await req.json())));
  }

  if (method === "GET" && join === "account/addresses") {
    const current = assertUser(user);
    return json(await listAddresses(current.id));
  }

  if (method === "POST" && join === "account/addresses") {
    const current = assertUser(user);
    return NextResponse.json(await createAddress(current.id, addressSchema.parse(await req.json())), { status: 201 });
  }

  if (method === "DELETE" && path[0] === "account" && path[1] === "addresses" && path.length === 3) {
    const current = assertUser(user);
    await deleteAddress(current.id, path[2]!);
    return json({ ok: true });
  }

  if (method === "GET" && join === "categories") {
    return json(await listCategories());
  }

  if (method === "GET" && join === "products") {
    const query = productQuerySchema.parse(q());
    return json(
      await listProducts({
        category: query.category,
        offers: query.offers === "true",
        q: query.q,
        full: query.full === "true",
      }),
    );
  }

  if (method === "GET" && path[0] === "products" && path.length === 2) {
    return json(await getProduct(path[1]!));
  }

  if (method === "GET" && join === "offers") {
    return json(await listProducts({ offers: true }));
  }

  if (method === "GET" && join === "restaurant") {
    return json(await getRestaurant());
  }

  if (method === "GET" && join === "restaurant/hours") {
    const restaurant = await getRestaurant();
    return json({ timezone: restaurant.timezone, holidayMode: restaurant.holidayMode, hours: restaurant.hours });
  }

  if (method === "GET" && path[0] === "legal" && path.length === 2) {
    const page = path[1]!;
    if (page !== "impressum" && page !== "agb" && page !== "datenschutz" && page !== "allergene") {
      throw new HttpError(404, "Seite nicht gefunden.", "NOT_FOUND");
    }
    return json(await getLegal(page));
  }

  if (method === "GET" && join === "delivery/areas") {
    const areas = await listDeliveryAreas();
    return json(
      areas.map((area) => ({
        id: area.id,
        postalCode: area.postalCode,
        locality: area.locality,
        minimumOrderCents: area.minimumOrderCents,
        deliveryFeeCents: area.deliveryFeeCents,
      })),
    );
  }

  if (method === "GET" && join === "delivery/suggest") {
    const query = z.string().trim().min(1).max(120).parse(req.nextUrl.searchParams.get("q") ?? "");
    return json({ suggestions: await suggestAddresses(query) });
  }

  if (method === "POST" && join === "delivery/check") {
    return json(await checkDelivery(deliveryCheckSchema.parse(await req.json())));
  }

  if (method === "GET" && join === "payments/methods") {
    return json(paymentMethods());
  }

  if (method === "POST" && join === "orders/quote") {
    return json(await quoteOrder(quoteSchema.parse(await req.json())));
  }

  if (method === "POST" && join === "orders") {
    await consumeRateLimit({ key: clientKey(req, "order"), limit: 30, windowMs: 15 * 60 * 1000 });
    const parsed = orderSchema.parse(await req.json());
    const order = await createOrder({ ...parsed, source: "WEBSITE" }, user?.id);
    return NextResponse.json(withPaypalPresentation(order), { status: 201 });
  }

  if (method === "GET" && join === "orders/my-orders") {
    const current = assertUser(user);
    return json((await listOwnOrders(current.id)).map((order) => withPaypalPresentation(order)));
  }

  if (method === "GET" && path[0] === "orders" && path[1] === "track" && path.length === 3) {
    return json(withPaypalPresentation(await getOrderByTrackingToken(path[2]!)));
  }

  if (method === "GET" && path[0] === "orders" && path[1] === "track" && path[3] === "sync" && path.length === 4) {
    const query = syncQuerySchema.parse(q());
    return json(await syncTrackedOrder(path[2]!, query.since ?? null, query.sinceId ?? null));
  }

  if (method === "POST" && path[0] === "orders" && path[1] === "track" && path[3] === "paypal-reference" && path.length === 4) {
    await consumeRateLimit({ key: clientKey(req, "paypal-ref"), limit: 20, windowMs: 15 * 60 * 1000 });
    const body = z.object({ transactionId: z.string().min(1).max(80) }).parse(await req.json());
    const { submitPaypalTransactionId } = await import("@/server/services/payments/paypal-manual.service");
    return json(await submitPaypalTransactionId({ trackingToken: path[2]!, transactionId: body.transactionId }));
  }

  if (method === "GET" && path[0] === "orders" && path.length === 2 && path[1] !== "quote" && path[1] !== "my-orders") {
    const current = assertUser(user);
    return json(withPaypalPresentation(await getOwnOrder(current.id, path[1]!)));
  }

  if (method === "GET" && join === "notifications") {
    if (!user) return json({ unreadCount: 0, items: [] });
    return json(await listCustomerNotifications(user.id));
  }

  if (method === "POST" && join === "notifications/read") {
    const current = assertUser(user);
    const body = notificationReadSchema.parse(await req.json().catch(() => ({})));
    return json(await markCustomerNotificationsRead(current.id, body.ids));
  }

  if (method === "POST" && join === "contact") {
    await consumeRateLimit({ key: clientKey(req, "contact"), limit: 10, windowMs: 15 * 60 * 1000 });
    const body = contactSchema.parse(await req.json());
    const message = await prisma.contactMessage.create({ data: body });
    return NextResponse.json({ id: message.id, stored: true, emailed: false }, { status: 201 });
  }

  if (method === "GET" && join === "admin/orders/sync") {
    assertAdmin(user);
    const query = syncQuerySchema.parse(q());
    return json(
      await syncAdminOrders({
        since: query.since ?? null,
        sinceId: query.sinceId ?? null,
        limit: query.limit,
      }),
    );
  }

  if (path[0] === "print-agent") {
    const { handlePrintAgentRequest } = await import("@/server/services/printing/print-http");
    return handlePrintAgentRequest(req, method, path);
  }

  if (path[0] === "admin") {
    const admin = assertAdmin(user);
    const adminPath = path.slice(1);
    const body = method === "GET" || method === "HEAD" ? undefined : await req.json().catch(() => ({}));
    const result = await handleAdminRequest({
      method,
      path: adminPath,
      url: req.nextUrl,
      body,
      adminUserId: admin.id,
      clientKey: clientKey(req, "archive-fail"),
    });
    if (result.headers?.["content-type"]?.includes("text/csv")) {
      return new NextResponse(String(result.body), {
        status: result.status ?? 200,
        headers: result.headers,
      });
    }
    if (result.headers?.["content-type"]?.includes("application/pdf") && typeof result.body === "string") {
      return new NextResponse(Buffer.from(result.body, "base64"), {
        status: result.status ?? 200,
        headers: result.headers,
      });
    }
    const response = NextResponse.json(result.body, { status: result.status ?? 200, headers: result.headers });
    if (result.archiveCookie === null) clearArchiveCookie(response);
    else if (result.archiveCookie) setArchiveCookie(response, result.archiveCookie.token, result.archiveCookie.maxAge);
    return response;
  }

  throw new HttpError(404, "API-Route nicht gefunden.", "NOT_FOUND");
}
