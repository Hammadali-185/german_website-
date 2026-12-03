import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { paymentMethods } from "@/server/services/payments/payments.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async () => json(paymentMethods()));
