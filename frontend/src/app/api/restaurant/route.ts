import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { getRestaurant } from "@/server/services/restaurant/restaurant.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async () => json(await getRestaurant()));
