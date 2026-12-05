import { prisma } from "@/server/db/prisma";
import { hashPassword, verifyPassword } from "@/server/utils/password";

function blank(value: string | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Resolve admin credentials from process env.
 * Accepts uppercase (preferred) and lowercase Vercel dashboard duplicates.
 * Does not log or return the password.
 */
export function readAdminEnvCredentials() {
  const email = blank(process.env.ADMIN_EMAIL) ?? blank(process.env.admin_email);
  const password = blank(process.env.ADMIN_PASSWORD) ?? blank(process.env.admin_password);
  return {
    email: email?.toLowerCase(),
    password,
    present: Boolean(email && password && password.length >= 8),
  };
}

let ensurePromise: Promise<{ ok: boolean; reason: string }> | null = null;

/**
 * Provision/sync the ADMIN user so Neon matches the configured Vercel credentials.
 * Preserves the existing email and password values from env — only updates the DB hash
 * when verification against env fails or the user is missing / not ADMIN.
 */
export async function ensureAdminFromEnv() {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const { email, password, present } = readAdminEnvCredentials();
      if (!present || !email || !password) {
        return { ok: false, reason: "missing_env" };
      }
      try {
        const existing = await prisma.user.findUnique({ where: { email } });
        if (existing && existing.role === "ADMIN" && (await verifyPassword(existing.passwordHash, password))) {
          return { ok: true, reason: "already_synced" };
        }
        const passwordHash = await hashPassword(password);
        await prisma.user.upsert({
          where: { email },
          update: {
            passwordHash,
            role: "ADMIN",
          },
          create: {
            email,
            passwordHash,
            firstName: "Restaurant",
            lastName: "Admin",
            role: "ADMIN",
            phone: "",
          },
        });
        return { ok: true, reason: existing ? "hash_synced" : "created" };
      } catch (error) {
        console.error("[ensure-admin] failed", {
          name: error instanceof Error ? error.name : "unknown",
          message: error instanceof Error ? error.message.slice(0, 120) : "unknown",
        });
        return { ok: false, reason: "error" };
      }
    })();
  }
  const result = await ensurePromise;
  if (!result.ok) ensurePromise = null;
  return result;
}
