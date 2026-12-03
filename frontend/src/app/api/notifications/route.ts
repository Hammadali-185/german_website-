import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { listCustomerNotifications } from "@/server/services/orders/notifications.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async ({ user }) => {
  if (!user) return json({ unreadCount: 0, items: [] });
  return json(await listCustomerNotifications(user.id));
});
