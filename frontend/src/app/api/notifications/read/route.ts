import { z } from "zod";
import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { assertUser } from "@/server/auth/session";
import { markCustomerNotificationsRead } from "@/server/services/orders/notifications.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const readSchema = z.object({
  ids: z.array(z.string().min(1)).max(50).optional(),
});

export const POST = apiRoute(async ({ req, user }) => {
  const current = assertUser(user);
  const body = readSchema.parse(await req.json().catch(() => ({})));
  return json(await markCustomerNotificationsRead(current.id, body.ids));
}, { auth: "user" });
