import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { loadBackendEnv } from "./load-backend-env";
import { clearRequestCookies, cookieHasFlag, requestCookies, setCookieHeaderLines } from "./http-cookie-jar";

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
const healthRoute = await import("@/app/api/health/route");
const csrfRoute = await import("@/app/api/auth/csrf/route");
const productsRoute = await import("@/app/api/products/route");

describe("API routing smoke — health, csrf, products", () => {
  afterEach(() => {
    process.env.SECURE_COOKIES = "false";
    resetEnvCache();
    clearRequestCookies();
  });

  beforeAll(() => {
    // Independent Next: no Express rewrite destination.
    process.env.EXPRESS_API_FALLBACK = "false";
    process.env.BACKEND_URL = "";
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("GET /api/health returns JSON liveness without DB", async () => {
    const res = await healthRoute.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok?: boolean; runtime?: string };
    expect(body.ok).toBe(true);
    expect(body.runtime).toBe("next");
  });

  it("GET /api/auth/csrf returns token and Secure cookie when SECURE_COOKIES=true", async () => {
    process.env.SECURE_COOKIES = "true";
    resetEnvCache();

    const res = await csrfRoute.GET();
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

  it("GET /api/products?full=true returns Neon catalog array", async () => {
    const req = new NextRequest("http://localhost/api/products?full=true");
    const res = await productsRoute.GET(req, { params: Promise.resolve({}) });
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
