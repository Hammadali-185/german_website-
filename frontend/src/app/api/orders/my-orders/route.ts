import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { assertUser } from "@/server/auth/session";
import { listOwnOrders } from "@/server/services/orders/orders.service";
import { withPaypalPresentation } from "@/server/services/payments/paypal-manual.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async ({ user }) => {
  const current = assertUser(user);
  return json((await listOwnOrders(current.id)).map((order) => withPaypalPresentation(order)));
}, { auth: "user" });
