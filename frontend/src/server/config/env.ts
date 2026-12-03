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
  PAYPAL_CLIENT_ID: z.string().default(""),
  PAYPAL_CLIENT_SECRET: z.string().default(""),
  STRIPE_SECRET_KEY: z.string().default(""),
  SOFORT_API_KEY: z.string().default(""),
});

export type ServerEnv = z.infer<typeof schema>;

let cached: ServerEnv | null = null;

export function getEnv(): ServerEnv {
  if (!cached) {
    const databaseUrl = normalizeDatabaseUrl(process.env.DATABASE_URL);
    if (databaseUrl) {
      process.env.DATABASE_URL = databaseUrl;
    }
    // Validate the *normalized* URL only — raw paste issues are fixed above.
    const issue = describeDatabaseUrlIssue(databaseUrl);
    if (issue) {
      throw new Error(issue);
    }
    const directUrl = normalizeDatabaseUrl(process.env.DIRECT_URL) || databaseUrl;
    cached = schema.parse({
      DATABASE_URL: databaseUrl,
      DIRECT_URL: directUrl,
      DATA_DIR: process.env.DATA_DIR,
      ADMIN_EMAIL: process.env.ADMIN_EMAIL,
      ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
      SECURE_COOKIES: process.env.SECURE_COOKIES,
      PAYPAL_RECEIVER_EMAIL: process.env.PAYPAL_RECEIVER_EMAIL,
      PAYPAL_CLIENT_ID: process.env.PAYPAL_CLIENT_ID,
      PAYPAL_CLIENT_SECRET: process.env.PAYPAL_CLIENT_SECRET,
      STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
      SOFORT_API_KEY: process.env.SOFORT_API_KEY,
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

export function secureCookies() {
  return getEnv().SECURE_COOKIES === "true";
}
