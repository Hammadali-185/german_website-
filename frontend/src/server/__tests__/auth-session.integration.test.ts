import { afterAll, describe, expect, it } from "vitest";
import { loadBackendEnv } from "./load-backend-env";

loadBackendEnv();

const { prisma } = await import("@/server/db/prisma");
const { registerUser, loginUser, logoutUser } = await import("@/server/services/authentication/auth.service");
const { hashToken } = await import("@/server/utils/password");
const { secureCookies } = await import("@/server/config/env");

const stamp = Date.now();
const email = `next-audit-${stamp}@example.com`;
const password = "AuditPass123!";
const createdUserIds: string[] = [];
const tokens: string[] = [];

describe("Next auth session services", () => {
  afterAll(async () => {
    if (tokens.length) await prisma.session.deleteMany({ where: { tokenHash: { in: tokens.map(hashToken) } } });
    if (createdUserIds.length) await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await prisma.$disconnect();
  });

  it("registers, logs in, and stores a DB session", async () => {
    const registered = await registerUser({
      email,
      password,
      firstName: "Audit",
      lastName: "User",
      phone: "07253111111",
    });
    createdUserIds.push(registered.user.id);
    tokens.push(registered.token);
    expect(registered.user.email).toBe(email);

    const loggedIn = await loginUser(email, password);
    tokens.push(loggedIn.token);
    const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(loggedIn.token) } });
    expect(session).toBeTruthy();
    expect(session!.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("rejects invalid login", async () => {
    await expect(loginUser(email, "wrong-password")).rejects.toBeTruthy();
  });

  it("logout deletes the session row", async () => {
    const loggedIn = await loginUser(email, password);
    tokens.push(loggedIn.token);
    await logoutUser(loggedIn.token);
    const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(loggedIn.token) } });
    expect(session).toBeNull();
  });

  it("SECURE_COOKIES reflects env (audit note only)", () => {
    // Does not mutate production env; records current test value.
    expect(typeof secureCookies()).toBe("boolean");
  });
});
