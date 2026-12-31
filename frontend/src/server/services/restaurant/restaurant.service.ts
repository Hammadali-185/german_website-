import { publicShopName } from "@/lib/shop-name";
import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";
import { ensurePublicShopName } from "@/server/services/restaurant/shop-name-schema";

export { cleanLegalContent, getLegal } from "@/server/services/restaurant/legal.service";

const HOURS_CACHE_MS = 10 * 60_000;
let hoursCache: {
  expires: number;
  value: { timezone: string; holidayMode: boolean; hours: Array<{ day: string; opens: string; closes: string }> };
} | null = null;

export function invalidateRestaurantHoursCache() {
  hoursCache = null;
}

export async function getRestaurantHours() {
  if (hoursCache && hoursCache.expires > Date.now()) return hoursCache.value;
  const restaurant = await getRestaurant();
  const value = {
    timezone: restaurant.timezone,
    holidayMode: restaurant.holidayMode,
    hours: restaurant.hours.map((hour) => ({ day: hour.day, opens: hour.opens, closes: hour.closes })),
  };
  hoursCache = { expires: Date.now() + HOURS_CACHE_MS, value };
  return value;
}

export async function getPrintAgentHours() {
  const { hoursForPrintAgent } = await import("@/server/services/printing/print-hours");
  return hoursForPrintAgent(await getRestaurantHours());
}

export async function getRestaurant() {
  await ensurePublicShopName();
  const restaurant = await prisma.restaurant.findFirst({ include: { hours: true } });
  if (!restaurant) throw new HttpError(503, "Restaurantdaten sind noch nicht geladen.", "NOT_READY");
  const promotion = await prisma.promotion.findUnique({ where: { slug: "phone-gift" } });
  return {
    ...restaurant,
    publicName: publicShopName(restaurant.publicName) || restaurant.publicName,
    tradeName: publicShopName(restaurant.tradeName) || restaurant.tradeName,
    legalName: publicShopName(restaurant.legalName) || restaurant.legalName,
    hours: restaurant.hours,
    announcement: promotion,
  };
}
