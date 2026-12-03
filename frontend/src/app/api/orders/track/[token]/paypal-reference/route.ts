import { z } from "zod";
import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { clientKey, consumeRateLimit } from "@/server/middleware/rateLimit";
import { HttpError } from "@/server/utils/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Cash-only policy: reject PayPal reference submissions. */
export const POST = apiRoute(async ({ req }) => {
  await consumeRateLimit({ key: clientKey(req, "order"), limit: 30, windowMs: 15 * 60 * 1000 });
  z.object({ transactionId: z.string().min(1).max(80) }).parse(await req.json());
  throw new HttpError(503, "PayPal ist derzeit nicht verfügbar. Bitte wählen Sie Barzahlung.", "PAYMENT_NOT_CONFIGURED");
});
