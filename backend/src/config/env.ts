import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  // Prisma migrations/seed use DIRECT_URL; default to DATABASE_URL for local single-URL setups.
  DIRECT_URL: z.string().min(1).optional(),
  PORT: z.coerce.number().default(4000),
  CLIENT_ORIGIN: z.string().default("http://localhost:3000"),
  DATA_DIR: z.string().default("../data"),
  ADMIN_EMAIL: z.string().email(),
  ADMIN_PASSWORD: z.string().min(8),
  SECURE_COOKIES: z.enum(["true", "false"]).default("false"),
  PAYPAL_RECEIVER_EMAIL: z.string().email().or(z.literal("")).default(""),
  PAYPAL_CLIENT_ID: z.string().default(""),
  PAYPAL_CLIENT_SECRET: z.string().default(""),
  STRIPE_SECRET_KEY: z.string().default(""),
  SOFORT_API_KEY: z.string().default(""),
});

const databaseUrl = process.env.DATABASE_URL;
export const env = schema.parse({
  DATABASE_URL: databaseUrl,
  DIRECT_URL: process.env.DIRECT_URL || databaseUrl,
  PORT: process.env.PORT,
  CLIENT_ORIGIN: process.env.CLIENT_ORIGIN,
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

export const secureCookies = env.SECURE_COOKIES === "true";
export const clientOrigins = env.CLIENT_ORIGIN.split(",").map((origin) => origin.trim()).filter(Boolean);
