/**
 * Upsert the admin user from ADMIN_EMAIL / ADMIN_PASSWORD.
 * Run locally against any database (including Render/Neon) — no Render Shell needed.
 *
 *   cd backend
 *   $env:DATABASE_URL="postgresql://..."
 *   $env:ADMIN_EMAIL="you@example.com"
 *   $env:ADMIN_PASSWORD="your-password"
 *   npm run reset-admin
 */
import argon2 from "argon2";
import { PrismaClient } from "@prisma/client";

const email = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? "";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}
if (!email || !email.includes("@")) {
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
  update: {
    passwordHash,
    role: "ADMIN",
    firstName: "Restaurant",
    lastName: "Admin",
  },
  create: {
    email,
    passwordHash,
    firstName: "Restaurant",
    lastName: "Admin",
    role: "ADMIN",
  },
});

console.log(`Admin ready: ${user.email} (${user.role})`);
await prisma.$disconnect();
