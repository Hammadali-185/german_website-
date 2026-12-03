const PLACEHOLDERS = new Set(["", "empty", "null", "undefined", "none", "-"]);

function cleanedEnv(value: string | undefined) {
  const cleaned = value?.trim() ?? "";
  if (!cleaned || PLACEHOLDERS.has(cleaned.toLowerCase())) return "";
  return cleaned.replace(/\/$/, "");
}

function fallbackDisabled(flag: string | undefined) {
  // Default OFF: independent Next serves /api. Dual-run must set EXPRESS_API_FALLBACK=true explicitly.
  const normalized = (flag ?? "false").trim().toLowerCase();
  return normalized === "false" || normalized === "0" || normalized === "off" || normalized === "no" || normalized === "";
}

function isLoopbackHostname(hostname: string) {
  const host = hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "0.0.0.0" || host === "[::1]";
}

function isPrivateIpv4(hostname: string) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return false;
  const parts = hostname.split(".").map(Number);
  if (parts.some((n) => Number.isNaN(n) || n > 255)) return true;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

/** Hostnames that must never be used as Vercel rewrite destinations (DNS_HOSTNAME_RESOLVED_PRIVATE). */
export function isPrivateOrLoopbackHostname(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isLoopbackHostname(host)) return true;
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) return true;
  if (isPrivateIpv4(host)) return true;
  return false;
}

export type RewriteOriginEnv = {
  VERCEL?: string;
  NODE_ENV?: string;
};

/**
 * Whether an origin may be used as an Express fallback rewrite destination.
 * On Vercel / production: public http(s) only (e.g. Render). Never localhost/private.
 * Locally: loopback allowed only for explicit dual-run testing.
 */
export function isAllowedExpressRewriteOrigin(origin: string, env: RewriteOriginEnv = process.env) {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;

  const onVercel = env.VERCEL === "1";
  const production = env.NODE_ENV === "production";
  if (isPrivateOrLoopbackHostname(url.hostname)) {
    if (onVercel || production) return false;
    return isLoopbackHostname(url.hostname.replace(/^\[|\]$/g, ""));
  }
  return true;
}

/** Treat blank and placeholder env values as unset so the Next rewrite can be used. */
export function publicApiBase(value = process.env.NEXT_PUBLIC_API_URL) {
  return cleanedEnv(value);
}

export function publicSocketUrl(
  value = process.env.NEXT_PUBLIC_SOCKET_URL,
  apiValue = process.env.NEXT_PUBLIC_API_URL,
) {
  const cleaned = cleanedEnv(value);
  if (cleaned) return cleaned;

  // Prefer the public API host for sockets when the site itself is only a frontend (e.g. Vercel).
  const api = publicApiBase(apiValue);
  if (api) return api;

  if (typeof window !== "undefined" && window.location.hostname !== "localhost") {
    // Same-origin only works when the API (and Socket.IO) is hosted with the site.
    return window.location.origin;
  }
  return "http://localhost:4000";
}

/**
 * Express origin for optional dual-run fallback only.
 * Returns "" when fallback is disabled, BACKEND_URL empty, or destination is unsafe.
 * Callers must not invent localhost:4000.
 */
export function expressFallbackOrigin(
  backendUrl = process.env.BACKEND_URL,
  fallbackFlag = process.env.EXPRESS_API_FALLBACK,
  env: RewriteOriginEnv = process.env,
) {
  if (fallbackDisabled(fallbackFlag)) return "";
  const origin = cleanedEnv(backendUrl);
  if (!origin) return "";
  if (!isAllowedExpressRewriteOrigin(origin, env)) return "";
  return origin;
}

/**
 * Next.js rewrite list for optional Express dual-run.
 * Empty when EXPRESS_API_FALLBACK=false or BACKEND_URL empty/unsafe —
 * unmatched /api then 404s in Next instead of proxying.
 */
export function apiFallbackRewrites(
  backendUrl = process.env.BACKEND_URL,
  fallbackFlag = process.env.EXPRESS_API_FALLBACK,
  env: RewriteOriginEnv = process.env,
) {
  const origin = expressFallbackOrigin(backendUrl, fallbackFlag, env);
  if (!origin) return [] as const;
  return [
    {
      source: "/api/:path*",
      destination: `${origin}/api/:path*`,
    },
  ] as const;
}

/** @deprecated Prefer expressFallbackOrigin(); empty means no Express dependency. Never invents localhost. */
export function backendOrigin(value = process.env.BACKEND_URL) {
  return expressFallbackOrigin(value, process.env.EXPRESS_API_FALLBACK);
}
