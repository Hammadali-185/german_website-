import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { getRestaurant } from "@/server/services/restaurant/restaurant.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async () => {
  const restaurant = await getRestaurant();
  return json({ timezone: restaurant.timezone, holidayMode: restaurant.holidayMode, hours: restaurant.hours });
});
