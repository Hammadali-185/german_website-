import { ensureCsrf, recoverCsrf } from "./csrf";
import { publicApiBase } from "./public-url";

export { ensureCsrf } from "./csrf";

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

export async function api<T>(path: string, init: RequestInit = {}, allowCsrfRetry = true): Promise<T> {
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
    if (allowCsrfRetry && data.code === "CSRF") {
      // Soft recovery only: sync to the live cookie, or mint once if none exists.
      await recoverCsrf();
      return api<T>(path, init, false);
    }
    throw new Error(typeof data.error === "string" ? data.error : "Die Anfrage ist fehlgeschlagen.");
  }
  return data as T;
}
