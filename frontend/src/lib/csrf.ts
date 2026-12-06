import { publicApiBase } from "./public-url";

const CSRF_COOKIE = "pb_csrf";
const CSRF_LOCK = "pb-csrf-refresh";

let memoryToken = "";
let inflight: Promise<string> | null = null;

export function readBrowserCsrfCookie() {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(/(?:^|; )pb_csrf=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : "";
}

function remember(token: string) {
  memoryToken = token;
  return token;
}

async function fetchCsrfToken(rotate = false): Promise<string> {
  const url = `${publicApiBase()}/api/auth/csrf${rotate ? "?rotate=1" : ""}`;
  const response = await fetch(url, { credentials: "include", cache: "no-store" });
  const data = (await response.json().catch(() => ({}))) as { csrfToken?: string; error?: string };
  if (!response.ok) {
    throw new Error(typeof data.error === "string" ? data.error : "CSRF-Token konnte nicht geladen werden.");
  }
  const token = readBrowserCsrfCookie() || data.csrfToken || "";
  if (!token) throw new Error("CSRF-Token fehlt in der Antwort.");
  return remember(token);
}

async function runRefresh(rotate: boolean): Promise<string> {
  if (!rotate) {
    const existing = readBrowserCsrfCookie();
    if (existing) return remember(existing);
  }
  return fetchCsrfToken(rotate);
}

async function singleFlightRefresh(rotate = false): Promise<string> {
  if (inflight) return inflight;

  const execute = () => runRefresh(rotate);

  const locked =
    typeof navigator !== "undefined" && typeof navigator.locks?.request === "function"
      ? navigator.locks.request(CSRF_LOCK, execute)
      : execute();

  inflight = Promise.resolve(locked).finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Current token: cookie is source of truth; mint at most once via single-flight. */
export async function ensureCsrf(): Promise<string> {
  const cookie = readBrowserCsrfCookie();
  if (cookie) return remember(cookie);
  if (memoryToken) return memoryToken;
  return singleFlightRefresh(false);
}

/**
 * Silent recovery after a CSRF mismatch.
 * Prefer the live cookie (fixes stale memory without reminting).
 * Mint only when no cookie exists. Rotation is reserved for a second failure.
 */
export async function recoverCsrf(options: { rotate?: boolean } = {}): Promise<string> {
  memoryToken = "";
  if (!options.rotate) {
    const cookie = readBrowserCsrfCookie();
    if (cookie) return remember(cookie);
    return singleFlightRefresh(false);
  }
  return singleFlightRefresh(true);
}

export function resetCsrfStateForTests() {
  memoryToken = "";
  inflight = null;
}

export const CSRF_COOKIE_NAME = CSRF_COOKIE;
