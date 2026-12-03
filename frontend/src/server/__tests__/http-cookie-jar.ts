import { NextRequest, type NextResponse } from "next/server";

/** Mutable request cookie jar used with a `next/headers` mock. */
export const requestCookies = new Map<string, string>();

export function clearRequestCookies() {
  requestCookies.clear();
}

export function applySetCookies(res: NextResponse) {
  for (const cookie of res.cookies.getAll()) {
    const value = cookie.value;
    if (!value) {
      requestCookies.delete(cookie.name);
      continue;
    }
    requestCookies.set(cookie.name, value);
  }
}

export function setCookieHeaderLines(res: NextResponse): string[] {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === "function") {
    return headers.getSetCookie();
  }
  const single = res.headers.get("set-cookie");
  return single ? [single] : [];
}

export function cookieHasFlag(setCookieLine: string, flag: string) {
  return setCookieLine
    .split(";")
    .map((part) => part.trim().toLowerCase())
    .some((part) => part === flag.toLowerCase());
}

export function makeRequest(
  method: string,
  url: string,
  init: { body?: unknown; csrf?: string; headers?: Record<string, string> } = {},
) {
  const headers = new Headers(init.headers);
  if (requestCookies.size) {
    headers.set(
      "cookie",
      [...requestCookies.entries()].map(([name, value]) => `${name}=${value}`).join("; "),
    );
  }
  if (init.csrf) headers.set("x-csrf-token", init.csrf);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new NextRequest(url, {
    method,
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}
