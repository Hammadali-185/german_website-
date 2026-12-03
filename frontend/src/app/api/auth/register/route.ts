import { NextResponse } from "next/server";
import { setSessionCookie } from "@/server/auth/cookies";
import { apiRoute } from "@/server/http/api-route";
import { clientKey, consumeRateLimit } from "@/server/middleware/rateLimit";
import { registerSchema } from "@/server/services/authentication/auth.schema";
import { registerUser } from "@/server/services/authentication/auth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = apiRoute(async ({ req }) => {
  await consumeRateLimit({ key: clientKey(req, "auth"), limit: 20, windowMs: 15 * 60 * 1000 });
  const result = await registerUser(registerSchema.parse(await req.json()));
  const res = NextResponse.json({ user: result.user }, { status: 201 });
  setSessionCookie(res, result.token);
  return res;
});
