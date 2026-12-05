import { z } from "zod";
import {
  describeDatabaseUrlIssue,
  normalizeDatabaseUrl,
} from "@/server/db/normalize-database-url";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  /** Optional; unused by frontend runtime (migrations use backend Prisma). */
  DIRECT_URL: z.string().min(1).optional(),
  DATA_DIR: z.string().default("../data"),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(8).optional(),
  SECURE_COOKIES: z.enum(["true", "false"]).default("false"),
  PAYPAL_RECEIVER_EMAIL: z.string().email().or(z.literal("")).default(""),
  /** Optional paypal.me username (without URL), e.g. `pizzablitz`. */
  PAYPAL_ME_USERNAME: z.string().default(""),
  /** Optional full PayPal.me / payment base URL. Amount may be appended when safe. */
  PAYPAL_PAYMENT_LINK: z.string().default(""),
  PAYPAL_CLIENT_ID: z.string().default(""),
  PAYPAL_CLIENT_SECRET: z.string().default(""),
  STRIPE_SECRET_KEY: z.string().default(""),
  SOFORT_API_KEY: z.string().default(""),
});

export type ServerEnv = z.infer<typeof schema>;

let cached: ServerEnv | null = null;

function blankToUndefined(value: string | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** Normalize common truthy/falsey env spellings used in dashboards. */
export function coerceSecureCookiesFlag(raw: string | undefined): "true" | "false" {
  if (raw == null || raw.trim() === "") {
    // Vercel / production HTTPS should default Secure cookies on.
    if (process.env.VERCEL === "1" || process.env.NODE_ENV === "production") return "true";
    return "false";
  }
  const value = raw.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(value)) return "true";
  if (["false", "0", "no", "off"].includes(value)) return "false";
  console.warn("[env] SECURE_COOKIES has unexpected value; using false", {
    length: raw.length,
  });
  return "false";
}

/**
 * Cookie Secure flag — must NOT depend on DATABASE_URL / full getEnv() parse.
 * CSRF issuance only needs this flag; tying it to Zod DATABASE_URL caused /api/auth/csrf 500s.
 */
export function secureCookies() {
  return coerceSecureCookiesFlag(process.env.SECURE_COOKIES) === "true";
}

function envAlias(...keys: string[]) {
  for (const key of keys) {
    const value = blankToUndefined(process.env[key]);
    if (value) return value;
  }
  return undefined;
}

export function getEnv(): ServerEnv {
  if (!cached) {
    // Prefer canonical uppercase keys; accept lowercase Vercel duplicates.
    const databaseUrl = normalizeDatabaseUrl(envAlias("DATABASE_URL", "database_url"));
    if (databaseUrl) {
      process.env.DATABASE_URL = databaseUrl;
    }
    // Validate the *normalized* URL only — raw paste issues are fixed above.
    const issue = describeDatabaseUrlIssue(databaseUrl);
    if (issue) {
      throw new Error(issue);
    }
    const directUrl = normalizeDatabaseUrl(envAlias("DIRECT_URL", "direct_url")) || databaseUrl;
    const paypalReceiver = blankToUndefined(process.env.PAYPAL_RECEIVER_EMAIL) ?? "";
    cached = schema.parse({
      DATABASE_URL: databaseUrl,
      DIRECT_URL: directUrl,
      DATA_DIR: envAlias("DATA_DIR", "data_dir"),
      ADMIN_EMAIL: envAlias("ADMIN_EMAIL", "admin_email"),
      ADMIN_PASSWORD: envAlias("ADMIN_PASSWORD", "admin_password"),
      SECURE_COOKIES: coerceSecureCookiesFlag(envAlias("SECURE_COOKIES", "secure_cookies")),
      PAYPAL_RECEIVER_EMAIL: paypalReceiver,
      PAYPAL_ME_USERNAME: envAlias("PAYPAL_ME_USERNAME", "paypal_me_username") ?? "",
      PAYPAL_PAYMENT_LINK: envAlias("PAYPAL_PAYMENT_LINK", "paypal_payment_link") ?? "",
      PAYPAL_CLIENT_ID: process.env.PAYPAL_CLIENT_ID ?? "",
      PAYPAL_CLIENT_SECRET: process.env.PAYPAL_CLIENT_SECRET ?? "",
      STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY ?? "",
      SOFORT_API_KEY: process.env.SOFORT_API_KEY ?? "",
    });
  }
  return cached;
}

/** Test-only: clear cached env so SECURE_COOKIES / DB URL changes take effect. */
export function resetEnvCache() {
  cached = null;
}

/** Lazy proxy so existing `env.X` service code keeps working. */
export const env: ServerEnv = new Proxy({} as ServerEnv, {
  get(_target, prop: keyof ServerEnv) {
    return getEnv()[prop];
  },
});
