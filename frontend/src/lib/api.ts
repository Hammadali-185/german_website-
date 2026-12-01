import { publicApiBase } from "./public-url";

let csrfToken = "";
let warming: Promise<void> | null = null;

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

export async function ensureCsrf() {
  if (csrfToken) return csrfToken;
  const response = await fetch(`${publicApiBase()}/api/auth/csrf`, { credentials: "include" });
  const data = (await response.json()) as { csrfToken?: string };
  csrfToken = data.csrfToken ?? "";
  return csrfToken;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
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
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof data.error === "string" ? data.error : "Die Anfrage ist fehlgeschlagen.");
  }
  return data as T;
}
