import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { loadBackendEnv } from "./load-backend-env";
import { clearRequestCookies, cookieHasFlag, makeRequest, requestCookies, setCookieHeaderLines } from "./http-cookie-jar";

loadBackendEnv();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = requestCookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
  }),
}));

const { resetEnvCache } = await import("@/server/config/env");
const { prisma } = await import("@/server/db/prisma");
const { CSRF_COOKIE } = await import("@/server/auth/cookies");
const api = await import("@/app/api/[...path]/route");

function params(path: string[]) {
  return { params: Promise.resolve({ path }) };
}

describe("API routing smoke — health, csrf, products", () => {
  afterEach(() => {
    process.env.SECURE_COOKIES = "false";
    resetEnvCache();
    clearRequestCookies();
  });

  beforeAll(() => {
    process.env.EXPRESS_API_FALLBACK = "false";
    process.env.BACKEND_URL = "";
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("GET /api/health returns JSON liveness without DB", async () => {
    const res = await api.GET(new NextRequest("http://localhost/api/health"), params(["health"]));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok?: boolean; runtime?: string };
    expect(body.ok).toBe(true);
    expect(body.runtime).toBe("next");
  });

  it("GET /api/auth/csrf returns token and Secure cookie when SECURE_COOKIES=true", async () => {
    process.env.SECURE_COOKIES = "true";
    resetEnvCache();

    const res = await api.GET(new NextRequest("http://localhost/api/auth/csrf"), params(["auth", "csrf"]));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { csrfToken?: string };
    expect(body.csrfToken).toBeTruthy();
    expect(body.csrfToken).not.toBe("pending");

    const lines = setCookieHeaderLines(res);
    const csrfLine = lines.find((line) => line.startsWith(`${CSRF_COOKIE}=`));
    expect(csrfLine).toBeTruthy();
    expect(csrfLine).toContain(`=${body.csrfToken}`);
    expect(cookieHasFlag(csrfLine!, "Secure")).toBe(true);
    expect(cookieHasFlag(csrfLine!, "HttpOnly")).toBe(false);
    expect(cookieHasFlag(csrfLine!, "SameSite=Lax")).toBe(true);
  });

  it("GET /api/auth/csrf reuses the existing cookie instead of reminting", async () => {
    const first = await api.GET(new NextRequest("http://localhost/api/auth/csrf"), params(["auth", "csrf"]));
    const firstBody = (await first.json()) as { csrfToken: string };
    requestCookies.set(CSRF_COOKIE, firstBody.csrfToken);

    const [second, third] = await Promise.all([
      api.GET(makeRequest("GET", "http://localhost/api/auth/csrf"), params(["auth", "csrf"])),
      api.GET(makeRequest("GET", "http://localhost/api/auth/csrf"), params(["auth", "csrf"])),
    ]);
    const secondBody = (await second.json()) as { csrfToken: string };
    const thirdBody = (await third.json()) as { csrfToken: string };

    expect(secondBody.csrfToken).toBe(firstBody.csrfToken);
    expect(thirdBody.csrfToken).toBe(firstBody.csrfToken);

    const rotated = await api.GET(
      makeRequest("GET", "http://localhost/api/auth/csrf?rotate=1"),
      params(["auth", "csrf"]),
    );
    const rotatedBody = (await rotated.json()) as { csrfToken: string };
    expect(rotatedBody.csrfToken).toBeTruthy();
    expect(rotatedBody.csrfToken).not.toBe(firstBody.csrfToken);
  });

  it("GET /api/products?full=true returns Neon catalog array", async () => {
    const req = new NextRequest("http://localhost/api/products?full=true");
    const res = await api.GET(req, params(["products"]));
    expect(res.status).toBe(200);
    const body = (await res.json()) as unknown;
    expect(Array.isArray(body)).toBe(true);
    expect((body as unknown[]).length).toBeGreaterThan(0);
    const first = (body as Array<{ id?: string; name?: string; variants?: unknown[] }>)[0];
    expect(first?.id).toBeTruthy();
    expect(first?.name).toBeTruthy();
    expect(Array.isArray(first?.variants)).toBe(true);
  });
});
