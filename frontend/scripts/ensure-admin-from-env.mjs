/**
 * Sync the ADMIN user hash to match ADMIN_EMAIL / ADMIN_PASSWORD from the environment.
 * Intended to run with production env injected (e.g. `vercel env run`) without printing secrets.
 *
 *   cd frontend
 *   npx vercel env run -e production -- node scripts/ensure-admin-from-env.mjs
 */
import argon2 from "argon2";
import { PrismaClient } from "@prisma/client";

const email = (process.env.ADMIN_EMAIL ?? process.env.admin_email ?? "").trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? process.env.admin_password ?? "";

if (!process.env.DATABASE_URL && !process.env.database_url) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}
if (!email.includes("@")) {
  console.error("ADMIN_EMAIL is required.");
  process.exit(1);
}
if (password.length < 8) {
  console.error("ADMIN_PASSWORD must be at least 8 characters.");
  process.exit(1);
}

const prisma = new PrismaClient();
const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
const user = await prisma.user.upsert({
  where: { email },
  update: { passwordHash, role: "ADMIN" },
  create: {
    email,
    passwordHash,
    firstName: "Restaurant",
    lastName: "Admin",
    role: "ADMIN",
    phone: "",
  },
});

console.log(`Admin synced: role=${user.role} email_len=${user.email.length} id_len=${user.id.length}`);
await prisma.$disconnect();
