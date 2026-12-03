import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { clientKey, consumeRateLimit } from "@/server/middleware/rateLimit";
import { quoteSchema } from "@/server/services/orders/orders.schema";
import { quoteOrder } from "@/server/services/orders/orders.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = apiRoute(async ({ req }) => {
  await consumeRateLimit({ key: clientKey(req, "order"), limit: 30, windowMs: 15 * 60 * 1000 });
  return json(await quoteOrder(quoteSchema.parse(await req.json())));
});
