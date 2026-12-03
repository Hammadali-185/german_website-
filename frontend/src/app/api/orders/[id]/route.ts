import { apiRoute } from "@/server/http/api-route";
import { param } from "@/server/http/params";
import { json } from "@/server/http/respond";
import { assertUser } from "@/server/auth/session";
import { getOwnOrder } from "@/server/services/orders/orders.service";
import { withPaypalPresentation } from "@/server/services/payments/paypal-manual.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async ({ params, user }) => {
  const current = assertUser(user);
  return json(withPaypalPresentation(await getOwnOrder(current.id, param(params.id))));
}, { auth: "user" });
