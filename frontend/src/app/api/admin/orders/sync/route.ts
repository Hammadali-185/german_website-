import { z } from "zod";
import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { syncAdminOrders } from "@/server/services/orders/order-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  since: z.string().optional(),
  sinceId: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const GET = apiRoute(async ({ req }) => {
  const query = querySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  return json(
    await syncAdminOrders({
      since: query.since ?? null,
      sinceId: query.sinceId ?? null,
      limit: query.limit,
    }),
  );
}, { auth: "admin" });
