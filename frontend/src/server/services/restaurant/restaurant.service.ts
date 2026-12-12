import { publicShopName } from "@/lib/shop-name";
import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";
import { ensurePublicShopName } from "@/server/services/restaurant/shop-name-schema";

export { cleanLegalContent, getLegal } from "@/server/services/restaurant/legal.service";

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
