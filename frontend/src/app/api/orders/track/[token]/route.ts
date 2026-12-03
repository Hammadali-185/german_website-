import { apiRoute } from "@/server/http/api-route";
import { param } from "@/server/http/params";
import { json } from "@/server/http/respond";
import { clientKey, consumeRateLimit } from "@/server/middleware/rateLimit";
import { getOrderByTrackingToken } from "@/server/services/orders/orders.service";
import { withPaypalPresentation } from "@/server/services/payments/paypal-manual.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async ({ req, params }) => {
  await consumeRateLimit({ key: clientKey(req, "order"), limit: 30, windowMs: 15 * 60 * 1000 });
  return json(withPaypalPresentation(await getOrderByTrackingToken(param(params.token))));
});
