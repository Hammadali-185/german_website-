import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";

export { cleanLegalContent, getLegal } from "@/server/services/restaurant/legal.service";

export async function getRestaurant() {
  const restaurant = await prisma.restaurant.findFirst({ include: { hours: true } });
  if (!restaurant) throw new HttpError(503, "Restaurantdaten sind noch nicht geladen.", "NOT_READY");
  const promotion = await prisma.promotion.findUnique({ where: { slug: "phone-gift" } });
  return {
    ...restaurant,
    hours: restaurant.hours,
    announcement: promotion,
  };
}
