import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { secureCookies } from "@/server/config/env";
import { newToken } from "@/server/utils/password";

export const SESSION_COOKIE = "pb_session";
export const CSRF_COOKIE = "pb_csrf";

const base = () =>
  ({
    sameSite: "lax" as const,
    secure: secureCookies(),
    path: "/",
  }) as const;

export function setSessionCookie(res: NextResponse, token: string) {
  res.cookies.set(SESSION_COOKIE, token, {
    ...base(),
    httpOnly: true,
    maxAge: 60 * 60 * 24 * 14,
  });
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE, "", {
    ...base(),
    httpOnly: true,
    maxAge: 0,
  });
}

export function issueCsrf(res: NextResponse) {
  const token = newToken();
  res.cookies.set(CSRF_COOKIE, token, {
    ...base(),
    httpOnly: false,
    maxAge: 60 * 60 * 12,
  });
  return token;
}

export async function readCookie(name: string) {
  const jar = await cookies();
  return jar.get(name)?.value;
}
