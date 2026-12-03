import { apiRoute } from "@/server/http/api-route";
import { param } from "@/server/http/params";
import { json } from "@/server/http/respond";
import { HttpError } from "@/server/utils/http";
import { getLegal } from "@/server/services/restaurant/restaurant.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async ({ params }) => {
  const page = param(params.page);
  if (page !== "impressum" && page !== "agb" && page !== "datenschutz" && page !== "allergene") {
    throw new HttpError(404, "Seite nicht gefunden.", "NOT_FOUND");
  }
  return json(await getLegal(page));
});
