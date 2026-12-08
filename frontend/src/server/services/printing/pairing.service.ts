import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";
import { hashToken, newToken } from "@/server/utils/password";
import { ensurePrintStorage } from "./print-schema";

const PAIRING_TTL_MS = 10 * 60 * 1000;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function hashValue(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function safeEqualHex(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function generatePairingCode() {
  const bytes = randomBytes(8);
  let code = "";
  for (let i = 0; i < 8; i += 1) {
    code += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  }
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function normalizePairingCode(code: string) {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

async function purgeExpiredPairings() {
  await prisma.printPairingSession.deleteMany({
    where: {
      consumedAt: null,
      expiresAt: { lt: new Date() },
    },
  });
}

/** Desktop app starts pairing. Returns a short code for the admin UI and a claim secret kept only on the PC. */
export async function startPrintPairing(input: { computerName: string }) {
  await ensurePrintStorage();
  await purgeExpiredPairings();
  const computerName = input.computerName.trim().slice(0, 80) || "Restaurant-PC";
  const pairingCode = generatePairingCode();
  const claimToken = `pbpc_${newToken()}`;
  const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
  await prisma.printPairingSession.create({
    data: {
      computerName,
      pairingCodeHash: hashValue(normalizePairingCode(pairingCode)),
      claimTokenHash: hashToken(claimToken),
      expiresAt,
    },
  });
  return {
    pairingCode,
    claimToken,
    expiresAt: expiresAt.toISOString(),
    expiresInSeconds: Math.floor(PAIRING_TTL_MS / 1000),
    apiBaseHint: "https://www.xn--pizzblitz-t1a.online",
  };
}

export async function listPendingPrintPairings() {
  await ensurePrintStorage();
  await purgeExpiredPairings();
  const now = new Date();
  const rows = await prisma.printPairingSession.findMany({
    where: { approvedAt: null, consumedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: "asc" },
    select: { id: true, computerName: true, expiresAt: true, createdAt: true },
  });
  return rows.map((row) => ({
    id: row.id,
    computerName: row.computerName,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  }));
}

/** Admin approves the code shown on the owner's PC. Does not return the permanent device token. */
export async function approvePrintPairing(pairingCode: string) {
  await ensurePrintStorage();
  await purgeExpiredPairings();
  const normalized = normalizePairingCode(pairingCode);
  if (normalized.length < 6) throw new HttpError(400, "Der Kopplungscode ist ungültig.", "PAIRING_CODE");
  const codeHash = hashValue(normalized);
  const session = await prisma.printPairingSession.findUnique({ where: { pairingCodeHash: codeHash } });
  if (!session || session.expiresAt.getTime() <= Date.now()) {
    throw new HttpError(404, "Kopplungscode ungültig oder abgelaufen.", "PAIRING_EXPIRED");
  }
  if (session.consumedAt) throw new HttpError(409, "Dieser Code wurde bereits verwendet.", "PAIRING_USED");
  if (session.approvedAt) {
    return { approved: true, computerName: session.computerName, expiresAt: session.expiresAt };
  }
  const updated = await prisma.printPairingSession.update({
    where: { id: session.id },
    data: { approvedAt: new Date() },
  });
  return { approved: true, computerName: updated.computerName, expiresAt: updated.expiresAt };
}

export async function pairingStatusForClaim(claimToken: string) {
  await ensurePrintStorage();
  if (!claimToken.startsWith("pbpc_") || claimToken.length < 20) {
    throw new HttpError(401, "Ungültige Kopplungsanfrage.", "PAIRING_CLAIM");
  }
  const session = await prisma.printPairingSession.findUnique({
    where: { claimTokenHash: hashToken(claimToken) },
  });
  if (!session || !safeEqualHex(session.claimTokenHash, hashToken(claimToken))) {
    throw new HttpError(404, "Kopplung nicht gefunden.", "PAIRING_CLAIM");
  }
  if (session.consumedAt) return { status: "consumed" as const };
  if (session.expiresAt.getTime() <= Date.now()) return { status: "expired" as const };
  if (!session.approvedAt) return { status: "pending" as const, expiresAt: session.expiresAt.toISOString() };
  return { status: "approved" as const, expiresAt: session.expiresAt.toISOString(), computerName: session.computerName };
}

/** Desktop app collects the permanent agent token after admin approval. Browser never sees this token. */
export async function completePrintPairing(claimToken: string) {
  await ensurePrintStorage();
  if (!claimToken.startsWith("pbpc_") || claimToken.length < 20) {
    throw new HttpError(401, "Ungültige Kopplungsanfrage.", "PAIRING_CLAIM");
  }
  const claimHash = hashToken(claimToken);
  const session = await prisma.printPairingSession.findUnique({ where: { claimTokenHash: claimHash } });
  if (!session || !safeEqualHex(session.claimTokenHash, claimHash)) {
    throw new HttpError(404, "Kopplung nicht gefunden.", "PAIRING_CLAIM");
  }
  if (session.expiresAt.getTime() <= Date.now()) {
    throw new HttpError(410, "Kopplungscode abgelaufen.", "PAIRING_EXPIRED");
  }
  if (!session.approvedAt) {
    throw new HttpError(409, "Kopplung noch nicht freigegeben.", "PAIRING_PENDING");
  }
  if (session.consumedAt) {
    throw new HttpError(409, "Kopplung wurde bereits abgeschlossen.", "PAIRING_USED");
  }

  const token = `pbpa_${newToken()}`;
  const agent = await prisma.$transaction(async (tx) => {
    const created = await tx.printAgent.create({
      data: {
        name: session.computerName.slice(0, 80),
        tokenHash: hashToken(token),
        tokenPrefix: token.slice(0, 12),
      },
    });
    const consumed = await tx.printPairingSession.updateMany({
      where: { id: session.id, consumedAt: null },
      data: { consumedAt: new Date(), agentId: created.id },
    });
    if (consumed.count !== 1) throw new HttpError(409, "Kopplung wurde bereits abgeschlossen.", "PAIRING_USED");
    // Re-pairing the same PC replaces its old entry; otherwise jobs can stay routed to a token nobody uses anymore.
    await tx.printAgent.updateMany({
      where: { id: { not: created.id }, name: created.name, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return created;
  });

  return {
    token,
    agent: { id: agent.id, name: agent.name, tokenPrefix: agent.tokenPrefix },
    apiBase: "https://www.xn--pizzblitz-t1a.online",
  };
}
