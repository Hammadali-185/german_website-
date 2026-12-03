import { apiRoute } from "@/server/http/api-route";
import { param } from "@/server/http/params";
import { json } from "@/server/http/respond";
import { getProduct } from "@/server/services/products/products.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async ({ params }) => json(await getProduct(param(params.id))));
