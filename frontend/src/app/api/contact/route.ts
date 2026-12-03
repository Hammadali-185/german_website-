import { NextResponse } from "next/server";
import { apiRoute } from "@/server/http/api-route";
import { prisma } from "@/server/db/prisma";
import { clientKey, consumeRateLimit } from "@/server/middleware/rateLimit";
import { contactSchema } from "@/server/services/orders/orders.schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = apiRoute(async ({ req }) => {
  await consumeRateLimit({ key: clientKey(req, "order"), limit: 30, windowMs: 15 * 60 * 1000 });
  const body = contactSchema.parse(await req.json());
  const message = await prisma.contactMessage.create({ data: body });
  return NextResponse.json({ id: message.id, stored: true, emailed: false }, { status: 201 });
});
