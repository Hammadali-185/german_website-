import { afterEach, describe, expect, it } from "vitest";
import { NextResponse } from "next/server";
import { loadBackendEnv } from "./load-backend-env";
import { cookieHasFlag, setCookieHeaderLines } from "./http-cookie-jar";

loadBackendEnv();

const { resetEnvCache, secureCookies } = await import("@/server/config/env");
const { clearSessionCookie, CSRF_COOKIE, issueCsrf, SESSION_COOKIE, setSessionCookie } =
  await import("@/server/auth/cookies");

describe("SECURE_COOKIES Set-Cookie headers", () => {
  afterEach(() => {
    process.env.SECURE_COOKIES = "false";
    resetEnvCache();
  });

  it("emits Secure on session and CSRF cookies when SECURE_COOKIES=true", () => {
    process.env.SECURE_COOKIES = "true";
    resetEnvCache();
    expect(secureCookies()).toBe(true);

    const sessionRes = NextResponse.json({ ok: true });
    setSessionCookie(sessionRes, "session-token-for-secure-test");
    const sessionLines = setCookieHeaderLines(sessionRes);
    const sessionLine = sessionLines.find((line) => line.startsWith(`${SESSION_COOKIE}=`));
    expect(sessionLine).toBeTruthy();
    expect(cookieHasFlag(sessionLine!, "Secure")).toBe(true);
    expect(cookieHasFlag(sessionLine!, "HttpOnly")).toBe(true);
    expect(cookieHasFlag(sessionLine!, "SameSite=Lax")).toBe(true);
    console.log("AUDIT_SECURE_SESSION_SET_COOKIE", sessionLine);

    const csrfRes = NextResponse.json({ ok: true });
    const token = issueCsrf(csrfRes);
    expect(token.length).toBeGreaterThan(8);
    const csrfLines = setCookieHeaderLines(csrfRes);
    const csrfLine = csrfLines.find((line) => line.startsWith(`${CSRF_COOKIE}=`));
    expect(csrfLine).toBeTruthy();
    expect(cookieHasFlag(csrfLine!, "Secure")).toBe(true);
    expect(cookieHasFlag(csrfLine!, "HttpOnly")).toBe(false);
    console.log("AUDIT_SECURE_CSRF_SET_COOKIE", csrfLine);
  });

  it("omits Secure when SECURE_COOKIES=false", () => {
    process.env.SECURE_COOKIES = "false";
    resetEnvCache();
    expect(secureCookies()).toBe(false);

    const res = NextResponse.json({ ok: true });
    setSessionCookie(res, "session-token-insecure");
    clearSessionCookie(res);
    const lines = setCookieHeaderLines(res);
    for (const line of lines.filter((entry) => entry.startsWith(`${SESSION_COOKIE}=`))) {
      expect(cookieHasFlag(line, "Secure")).toBe(false);
    }
  });
});
