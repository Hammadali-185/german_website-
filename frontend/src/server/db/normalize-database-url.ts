/**
 * Prepare DATABASE_URL for Prisma before the client connects.
 *
 * Prisma reports "invalid port number" when the authority is misread — typically
 * unescaped `#` `/` `?` `@` `:` in the password, quotes/whitespace, or `host:/db`.
 *
 * Neon pooler hosts (`*-pooler.*`) listen on 5432, not 6543. Never rewrite a
 * working Neon URL onto 6543.
 *
 * Never log the returned URL; it contains credentials.
 */

export type DatabaseUrlStructure = {
  present: boolean;
  length: number;
  protocol: "postgresql" | "postgres" | "other" | "missing";
  hasWrappingQuotes: boolean;
  hasWhitespace: boolean;
  hasChannelBinding: boolean;
  hasPoolerHost: boolean;
  hasNeonHost: boolean;
  hasLocalhostHost: boolean;
  hasUserInfo: boolean;
  hasExplicitPort: boolean;
  port: number | null;
  queryKeys: string[];
  userinfoEncoded: boolean;
  parseIssue: string | null;
};

export function normalizeDatabaseUrl(raw: string | undefined | null): string | undefined {
  if (raw == null) return undefined;

  let value = String(raw).replace(/^\uFEFF/, "").trim();
  // Common paste mistakes: KEY=value, smart quotes, wrapping quotes
  value = value.replace(/^DATABASE_URL\s*=\s*/i, "").trim();
  value = value.replace(/^[\u201C\u201D\u2018\u2019"']+|[\u201C\u201D\u2018\u2019"']+$/g, "").trim();
  if (!value) return undefined;

  const protoMatch = /^(postgres(?:ql)?):\/\//i.exec(value);
  if (!protoMatch) return value;

  const protocol = protoMatch[1].toLowerCase() === "postgres" ? "postgres" : "postgresql";
  const remainder = value.slice(protoMatch[0].length);

  // last `@` separates userinfo from host — passwords may contain `@`, `#`, `/`, `?`
  const at = remainder.lastIndexOf("@");
  if (at === -1) return value;

  const userinfo = remainder.slice(0, at);
  const hostAndRest = remainder.slice(at + 1);

  const colon = userinfo.indexOf(":");
  const username = colon === -1 ? userinfo : userinfo.slice(0, colon);
  const password = colon === -1 ? undefined : userinfo.slice(colon + 1);

  const hostEnd = hostAndRest.search(/[/?#]/);
  let hostPort = hostEnd === -1 ? hostAndRest : hostAndRest.slice(0, hostEnd);
  let rest = hostEnd === -1 ? "" : hostAndRest.slice(hostEnd);

  // Empty port (`host:` / `host:/db`) → drop so Prisma uses default 5432
  if (hostPort.endsWith(":")) {
    hostPort = hostPort.slice(0, -1);
  }

  // Only add an explicit port when missing. Neon (pooler and direct) uses 5432.
  if (hostPort && !/:\d+$/.test(hostPort) && !hostPort.startsWith("[")) {
    hostPort = `${hostPort}:5432`;
  }

  // channel_binding is unnecessary for Prisma and often pasted into Vercel env values.
  rest = stripQueryParam(rest, "channel_binding");

  const safeUser = encodeURIComponent(decodeURIComponentSafe(username));
  const safePass =
    password === undefined ? undefined : encodeURIComponent(decodeURIComponentSafe(password));
  const authority = safePass === undefined ? safeUser : `${safeUser}:${safePass}`;

  return `${protocol}://${authority}@${hostPort}${rest}`;
}

function stripQueryParam(rest: string, key: string): string {
  if (!rest) return rest;
  const [pathPart, queryAndHash = ""] = splitOnce(rest, "?");
  if (!queryAndHash) return rest;
  const [query, hash = ""] = splitOnce(queryAndHash, "#");
  const kept = query
    .split("&")
    .filter((part) => part && !part.toLowerCase().startsWith(`${key.toLowerCase()}=`));
  const q = kept.length ? `?${kept.join("&")}` : "";
  const h = hash ? `#${hash}` : "";
  // pathPart includes leading / or is empty; preserve leading ?-less forms like `/db`
  if (!pathPart.startsWith("/") && !pathPart.startsWith("#") && pathPart.length === 0) {
    return `${q}${h}`;
  }
  return `${pathPart}${q}${h}`;
}

function splitOnce(value: string, sep: string): [string, string | undefined] {
  const i = value.indexOf(sep);
  if (i === -1) return [value, undefined];
  return [value.slice(0, i), value.slice(i + 1)];
}

function decodeURIComponentSafe(value: string): string {
  try {
    if (!/%[0-9A-Fa-f]{2}/.test(value)) return value;
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Human-readable reason Prisma would reject this URL — never includes secrets. */
export function describeDatabaseUrlIssue(raw: string | undefined | null): string | null {
  const structure = inspectDatabaseUrl(raw);
  return structure.parseIssue;
}

/**
 * Non-sensitive structural diagnostics for logs /health.
 * Never includes password, userinfo, or the full connection string.
 */
export function inspectDatabaseUrl(raw: string | undefined | null): DatabaseUrlStructure {
  const original = raw == null ? "" : String(raw);
  const present = original.trim().length > 0;
  if (!present) {
    return {
      present: false,
      length: 0,
      protocol: "missing",
      hasWrappingQuotes: false,
      hasWhitespace: false,
      hasChannelBinding: false,
      hasPoolerHost: false,
      hasNeonHost: false,
      hasLocalhostHost: false,
      hasUserInfo: false,
      hasExplicitPort: false,
      port: null,
      queryKeys: [],
      userinfoEncoded: false,
      parseIssue: "DATABASE_URL is missing or empty.",
    };
  }

  const hasWrappingQuotes = /^[\s\uFEFF]*[\u201C\u201D\u2018\u2019"']|[\u201C\u201D\u2018\u2019"'][\s]*$/.test(
    original,
  );
  const hasWhitespace = /^\s|\s$|\n|\r/.test(original);
  const hasChannelBinding = /channel_binding=/i.test(original);
  const hasPoolerHost = /pooler\./i.test(original);
  const hasNeonHost = /neon\.tech/i.test(original);
  const hasLocalhostHost = /@(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])[:/]/i.test(original) ||
    /postgres(?:ql)?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])[:/]/i.test(original);

  let protocol: DatabaseUrlStructure["protocol"] = "other";
  if (/^[\s\uFEFF"']*postgresql:\/\//i.test(original)) protocol = "postgresql";
  else if (/^[\s\uFEFF"']*postgres:\/\//i.test(original)) protocol = "postgres";

  const normalized = normalizeDatabaseUrl(original);
  let port: number | null = null;
  let hasExplicitPort = /@[^/?#]+:\d+(?:[/?#]|$)/.test(original.replace(/^[\s\uFEFF"']+|["']+$/g, ""));
  let queryKeys: string[] = [];
  let userinfoEncoded = /%[0-9A-Fa-f]{2}/.test(original.split("@")[0] ?? "");
  let parseIssue: string | null = null;

  if (!normalized) {
    parseIssue = "DATABASE_URL is missing or empty.";
  } else if (!/^postgres(ql)?:\/\//i.test(normalized)) {
    parseIssue =
      "DATABASE_URL must start with postgresql:// or postgres:// (remove wrapping quotes or DATABASE_URL= prefix).";
  } else {
    const withoutProtocol = normalized.replace(/^postgres(ql)?:\/\//i, "");
    const at = withoutProtocol.lastIndexOf("@");
    if (at === -1) {
      parseIssue =
        "DATABASE_URL is missing host credentials (user:password@host). A local URL like postgresql://localhost:5432/... cannot work on Vercel — use the Neon pooled connection string.";
    } else {
      const after = withoutProtocol.slice(at + 1);
      const hostPort = after.split(/[/?#]/)[0] ?? "";
      const portMatch = /:(\d+)$/.exec(hostPort);
      if (portMatch) {
        port = Number(portMatch[1]);
        hasExplicitPort = true;
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          parseIssue = "DATABASE_URL has an invalid port number.";
        }
      }
      const q = after.includes("?") ? after.slice(after.indexOf("?") + 1).split("#")[0] : "";
      queryKeys = q
        ? q.split("&").map((p) => p.split("=")[0] ?? "").filter(Boolean)
        : [];
    }
  }

  if (!parseIssue && hasLocalhostHost && process.env.VERCEL === "1") {
    parseIssue =
      "DATABASE_URL points at localhost while running on Vercel; set the Neon pooled production URL.";
  }

  // Detect password characters that break Prisma before encoding
  const stripped = original.replace(/^\uFEFF/, "").trim().replace(/^DATABASE_URL\s*=\s*/i, "");
  const unquoted = stripped.replace(/^[\u201C\u201D\u2018\u2019"']+|[\u201C\u201D\u2018\u2019"']+$/g, "");
  const rem = unquoted.replace(/^postgres(?:ql)?:\/\//i, "");
  const atRaw = rem.lastIndexOf("@");
  if (atRaw !== -1) {
    const userinfo = rem.slice(0, atRaw);
    const pw = userinfo.includes(":") ? userinfo.slice(userinfo.indexOf(":") + 1) : "";
    if (pw && /[/#?@]/.test(pw) && !/%[0-9A-Fa-f]{2}/.test(pw)) {
      parseIssue =
        parseIssue ??
        "DATABASE_URL password contains unescaped reserved characters; they will be percent-encoded at runtime.";
    }
  }

  const hasUserInfo = /postgres(?:ql)?:\/\/[^/@]+@/i.test(
    (normalized ?? original).replace(/^[\s\uFEFF"']+|["']+$/g, ""),
  );

  return {
    present: true,
    length: original.length,
    protocol,
    hasWrappingQuotes,
    hasWhitespace,
    hasChannelBinding,
    hasPoolerHost,
    hasNeonHost,
    hasLocalhostHost,
    hasUserInfo,
    hasExplicitPort,
    port,
    queryKeys,
    userinfoEncoded,
    parseIssue,
  };
}
