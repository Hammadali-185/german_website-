import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { listProducts } from "@/server/services/products/products.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async () => json(await listProducts({ offers: true })));
