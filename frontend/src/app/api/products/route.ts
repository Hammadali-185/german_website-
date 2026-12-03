import { z } from "zod";
import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { listProducts } from "@/server/services/products/products.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  category: z.string().optional(),
  offers: z.enum(["true", "false"]).optional(),
  full: z.enum(["true", "false"]).optional(),
  q: z.string().optional(),
});

export const GET = apiRoute(async ({ req }) => {
  const query = querySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  return json(
    await listProducts({
      category: query.category,
      offers: query.offers === "true",
      q: query.q,
      full: query.full === "true",
    }),
  );
});
