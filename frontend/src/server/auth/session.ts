import type { User } from "@prisma/client";
import { readCookie, SESSION_COOKIE } from "@/server/auth/cookies";
import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";
import { hashToken } from "@/server/utils/password";

export async function loadSessionUser(): Promise<User | null> {
  const token = await readCookie(SESSION_COOKIE);
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  if (!session || session.expiresAt.getTime() < Date.now()) return null;
  return session.user;
}

export function assertUser(user: User | null): User {
  if (!user) throw new HttpError(401, "Anmeldung erforderlich.", "AUTH");
  return user;
}

export function assertAdmin(user: User | null): User {
  const current = assertUser(user);
  if (current.role !== "ADMIN") throw new HttpError(403, "Keine Berechtigung.", "FORBIDDEN");
  return current;
}
