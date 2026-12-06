import { publicApiBase } from "./public-url";

let csrfToken = "";
let csrfRequest: Promise<string> | null = null;
let warming: Promise<void> | null = null;

function browserCsrfCookie() {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(/(?:^|; )pb_csrf=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : "";
}

/** Fire-and-forget ping so a sleeping Render API starts before login/admin. */
export function warmApi() {
  if (warming) return warming;
  warming = fetch(`${publicApiBase()}/api/health`, { credentials: "omit", cache: "no-store" })
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      window.setTimeout(() => {
        warming = null;
      }, 60_000);
    });
  return warming;
}

export async function ensureCsrf(force = false) {
  if (!force) {
    const cookie = browserCsrfCookie();
    if (cookie) {
      csrfToken = cookie;
      return cookie;
    }
    if (csrfToken) return csrfToken;
  } else {
    csrfToken = "";
  }
  if (!csrfRequest) {
    csrfRequest = fetch(`${publicApiBase()}/api/auth/csrf`, { credentials: "include", cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as { csrfToken?: string };
        csrfToken = browserCsrfCookie() || data.csrfToken || "";
        return csrfToken;
      })
      .finally(() => {
        csrfRequest = null;
      });
  }
  return csrfRequest;
}

export async function api<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    headers.set("content-type", "application/json");
    headers.set("x-csrf-token", await ensureCsrf());
  }
  const { signal, ...rest } = init;
  const response = await fetch(`${publicApiBase()}${path}`, {
    ...rest,
    headers,
    credentials: "include",
    signal,
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!response.ok) {
    if (retry && data.code === "CSRF") {
      await ensureCsrf(true);
      return api<T>(path, init, false);
    }
    throw new Error(typeof data.error === "string" ? data.error : "Die Anfrage ist fehlgeschlagen.");
  }
  return data as T;
}
