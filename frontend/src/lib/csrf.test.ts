import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

type CookieJar = Map<string, string>;

function installDocumentCookie(jar: CookieJar) {
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      get cookie() {
        return [...jar.entries()].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; ");
      },
      set cookie(value: string) {
        const [pair] = value.split(";");
        const eq = pair.indexOf("=");
        if (eq < 0) return;
        const name = pair.slice(0, eq).trim();
        const raw = pair.slice(eq + 1).trim();
        if (!raw) jar.delete(name);
        else jar.set(name, decodeURIComponent(raw));
      },
    },
  });
}

describe("csrf single-flight and cookie sync", () => {
  const jar: CookieJar = new Map();

  beforeEach(() => {
    jar.clear();
    fetchMock.mockReset();
    installDocumentCookie(jar);
    vi.resetModules();
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "document");
  });

  it("shares one refresh promise across concurrent ensureCsrf calls", async () => {
    let resolveFetch: ((value: Response) => void) | null = null;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const { ensureCsrf, resetCsrfStateForTests } = await import("./csrf");
    resetCsrfStateForTests();

    const first = ensureCsrf();
    const second = ensureCsrf();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch!(
      new Response(JSON.stringify({ csrfToken: "token-a" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    // Simulate browser applying Set-Cookie from the response.
    jar.set("pb_csrf", "token-a");

    await expect(Promise.all([first, second])).resolves.toEqual(["token-a", "token-a"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("prefers the live cookie over a stale memory token", async () => {
    jar.set("pb_csrf", "cookie-live");
    const { ensureCsrf, resetCsrfStateForTests } = await import("./csrf");
    resetCsrfStateForTests();

    await expect(ensureCsrf()).resolves.toBe("cookie-live");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("recoverCsrf syncs from cookie without reminting when the cookie exists", async () => {
    jar.set("pb_csrf", "cookie-b");
    const { recoverCsrf, resetCsrfStateForTests } = await import("./csrf");
    resetCsrfStateForTests();

    await expect(recoverCsrf()).resolves.toBe("cookie-b");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("api retries a CSRF failure once after soft cookie sync without reminting", async () => {
    // Seed memory with a stale token, then advance the cookie (classic race).
    jar.set("pb_csrf", "token-a");
    const csrfMod = await import("./csrf");
    csrfMod.resetCsrfStateForTests();
    await csrfMod.ensureCsrf();
    jar.set("pb_csrf", "token-b");

    let posts = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/orders/quote")) {
        posts += 1;
        const header = new Headers(init?.headers).get("x-csrf-token");
        if (posts === 1) {
          // ensureCsrf prefers the live cookie, so the first attempt already uses token-b.
          expect(header).toBe("token-b");
          return new Response(JSON.stringify({ error: "CSRF-Prüfung fehlgeschlagen.", code: "CSRF" }), {
            status: 403,
            headers: { "content-type": "application/json" },
          });
        }
        expect(header).toBe("token-b");
        return new Response(JSON.stringify({ totalCents: 1200 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    const { api } = await import("./api");
    await expect(api("/api/orders/quote", { method: "POST", body: "{}" })).resolves.toEqual({ totalCents: 1200 });
    expect(posts).toBe(2);
    expect(fetchMock.mock.calls.every((call) => !String(call[0]).includes("/api/auth/csrf"))).toBe(true);
  });

  it("does not remint when many mutating calls start together with an existing cookie", async () => {
    jar.set("pb_csrf", "shared");
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/auth/csrf")) {
        throw new Error("csrf endpoint must not be hit when cookie exists");
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const { resetCsrfStateForTests } = await import("./csrf");
    resetCsrfStateForTests();
    const { api } = await import("./api");

    await Promise.all([
      api("/api/orders/quote", { method: "POST", body: "{}" }),
      api("/api/orders", { method: "POST", body: "{}" }),
      api("/api/orders/quote", { method: "POST", body: "{}" }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
