import { NextResponse } from "next/server";
import { apiRoute } from "@/server/http/api-route";
import { clientKey, consumeRateLimit } from "@/server/middleware/rateLimit";
import { orderSchema } from "@/server/services/orders/orders.schema";
import { createOrder } from "@/server/services/orders/orders.service";
import { withPaypalPresentation } from "@/server/services/payments/paypal-manual.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = apiRoute(async ({ req, user }) => {
  await consumeRateLimit({ key: clientKey(req, "order"), limit: 30, windowMs: 15 * 60 * 1000 });
  const order = await createOrder(orderSchema.parse(await req.json()), user?.id);
  return NextResponse.json(withPaypalPresentation(order), { status: 201 });
});
