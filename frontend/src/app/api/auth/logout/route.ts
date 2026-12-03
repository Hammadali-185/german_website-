import { NextResponse } from "next/server";
import { clearSessionCookie, readCookie, SESSION_COOKIE } from "@/server/auth/cookies";
import { apiRoute } from "@/server/http/api-route";
import { logoutUser } from "@/server/services/authentication/auth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = apiRoute(async () => {
  await logoutUser(await readCookie(SESSION_COOKIE));
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
});
