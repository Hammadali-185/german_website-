/**
 * Prepare DATABASE_URL for Prisma before the client connects.
 *
 * Prisma’s parser reports "invalid port number" when the authority is misread —
 * most often because the password contains unescaped `#`, `/`, `?`, `@`, or `:`,
 * or because the value was pasted with quotes / whitespace / an empty port (`host:/db`).
 *
 * Never log the returned URL; it contains credentials.
 */
export function normalizeDatabaseUrl(raw: string | undefined | null): string | undefined {
  if (raw == null) return undefined;

  let value = String(raw).replace(/^\uFEFF/, "").trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  if (!value) return undefined;

  const protoMatch = /^(postgres(?:ql)?):\/\//i.exec(value);
  if (!protoMatch) return value;

  const protocol = protoMatch[1].toLowerCase() === "postgres" ? "postgres" : "postgresql";
  const remainder = value.slice(protoMatch[0].length);

  // last `@` separates userinfo from host — passwords may contain `@`, `#`, `/`, `?`
  const at = remainder.lastIndexOf("@");
  if (at === -1) return value;

  const userinfo = remainder.slice(0, at);
  let hostAndRest = remainder.slice(at + 1);

  const colon = userinfo.indexOf(":");
  const username = colon === -1 ? userinfo : userinfo.slice(0, colon);
  const password = colon === -1 ? undefined : userinfo.slice(colon + 1);

  const hostEnd = hostAndRest.search(/[/?#]/);
  let hostPort = hostEnd === -1 ? hostAndRest : hostAndRest.slice(0, hostEnd);
  const rest = hostEnd === -1 ? "" : hostAndRest.slice(hostEnd);

  // Empty port (`host:` / `host:/db`) → drop so we can add the Neon default below.
  if (hostPort.endsWith(":")) {
    hostPort = hostPort.slice(0, -1);
  }

  // Ensure Neon hosts have an explicit port (pooled 6543 / direct 5432).
  if (hostPort && !/:\d+$/.test(hostPort) && !hostPort.startsWith("[")) {
    const isPooler = /[-.]pooler\./i.test(hostPort);
    hostPort = `${hostPort}:${isPooler ? "6543" : "5432"}`;
  }

  const safeUser = encodeURIComponent(decodeURIComponentSafe(username));
  const safePass =
    password === undefined ? undefined : encodeURIComponent(decodeURIComponentSafe(password));
  const authority = safePass === undefined ? safeUser : `${safeUser}:${safePass}`;

  return `${protocol}://${authority}@${hostPort}${rest}`;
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
  if (raw == null || !String(raw).trim()) return "DATABASE_URL is missing or empty.";
  const normalized = normalizeDatabaseUrl(raw);
  if (!normalized) return "DATABASE_URL is missing or empty.";
  if (!/^postgres(ql)?:\/\//i.test(normalized)) {
    return "DATABASE_URL must start with postgresql:// or postgres:// (remove surrounding quotes).";
  }
  const withoutProtocol = normalized.replace(/^postgres(ql)?:\/\//i, "");
  const at = withoutProtocol.lastIndexOf("@");
  if (at === -1) return "DATABASE_URL is missing host credentials (user@host).";
  const hostPort = (withoutProtocol.slice(at + 1).split(/[/?#]/)[0] ?? "");
  const portMatch = /:(\d+)$/.exec(hostPort);
  if (portMatch) {
    const port = Number(portMatch[1]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return "DATABASE_URL has an invalid port number.";
    }
  }
  return null;
}
