import { z } from "zod";
import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { checkDelivery } from "@/server/services/delivery/delivery.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkSchema = z.object({
  postalCode: z.string().trim().regex(/^\d{5}$/, "Bitte eine fünfstellige Postleitzahl eingeben."),
  city: z.string().trim().optional(),
  locality: z.string().trim().optional(),
  district: z.string().trim().optional(),
  subtotalCents: z.number().int().nonnegative().optional(),
});

export const POST = apiRoute(async ({ req }) => json(await checkDelivery(checkSchema.parse(await req.json()))));
