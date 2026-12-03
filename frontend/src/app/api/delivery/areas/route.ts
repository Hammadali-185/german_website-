import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { listDeliveryAreas } from "@/server/services/delivery/delivery.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async () => {
  const areas = await listDeliveryAreas();
  return json(
    areas.map((area) => ({
      id: area.id,
      postalCode: area.postalCode,
      locality: area.locality,
      minimumOrderCents: area.minimumOrderCents,
      deliveryFeeCents: area.deliveryFeeCents,
    })),
  );
});
