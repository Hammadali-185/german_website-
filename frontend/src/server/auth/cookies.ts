import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { secureCookies } from "@/server/config/env";
import { newToken } from "@/server/utils/password";

export const SESSION_COOKIE = "pb_session";
export const CSRF_COOKIE = "pb_csrf";
export const ARCHIVE_COOKIE = "pb_archive";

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

export function setArchiveCookie(res: NextResponse, token: string, maxAge: number) {
  res.cookies.set(ARCHIVE_COOKIE, token, {
    ...base(),
    httpOnly: true,
    maxAge,
  });
}

export function clearArchiveCookie(res: NextResponse) {
  res.cookies.set(ARCHIVE_COOKIE, "", {
    ...base(),
    httpOnly: true,
    maxAge: 0,
  });
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE, "", {
    ...base(),
    httpOnly: true,
    maxAge: 0,
  });
}

function setCsrfCookie(res: NextResponse, token: string) {
  res.cookies.set(CSRF_COOKIE, token, {
    ...base(),
    httpOnly: false,
    maxAge: 60 * 60 * 12,
  });
}

export function issueCsrf(res: NextResponse) {
  const token = newToken();
  setCsrfCookie(res, token);
  return token;
}

/**
 * Prefer the request's existing CSRF cookie so concurrent /api/auth/csrf calls
 * return the same token instead of overwriting each other.
 * Pass rotate=true only when the client must deliberately mint a new value.
 */
export async function ensureCsrfOnResponse(res: NextResponse, options: { rotate?: boolean } = {}) {
  if (!options.rotate) {
    const existing = await readCookie(CSRF_COOKIE);
    if (existing) {
      setCsrfCookie(res, existing);
      return existing;
    }
  }
  return issueCsrf(res);
}

export async function readCookie(name: string) {
  const jar = await cookies();
  return jar.get(name)?.value;
}
