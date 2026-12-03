import { z } from "zod";
import { apiRoute } from "@/server/http/api-route";
import { param } from "@/server/http/params";
import { json } from "@/server/http/respond";
import { clientKey, consumeRateLimit } from "@/server/middleware/rateLimit";
import { syncTrackedOrder } from "@/server/services/orders/order-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  since: z.string().optional(),
  sinceId: z.string().optional(),
});

export const GET = apiRoute(async ({ req, params }) => {
  await consumeRateLimit({ key: clientKey(req, "order"), limit: 30, windowMs: 15 * 60 * 1000 });
  const query = querySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  return json(await syncTrackedOrder(param(params.token), query.since ?? null, query.sinceId ?? null));
});
