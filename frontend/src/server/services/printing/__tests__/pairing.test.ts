import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBackendEnv } from "@/server/__tests__/load-backend-env";

loadBackendEnv();

const { prisma } = await import("@/server/db/prisma");
const {
  approvePrintPairing,
  completePrintPairing,
  pairingStatusForClaim,
  startPrintPairing,
} = await import("../pairing.service");
const { authenticatePrintAgent, revokePrintAgent } = await import("../print.service");
const { ensurePrintStorage } = await import("../print-schema");

describe("print device pairing", () => {
  const agentIds: string[] = [];

  beforeAll(async () => {
    await ensurePrintStorage();
  });

  afterAll(async () => {
    if (agentIds.length) {
      await prisma.printPairingSession.deleteMany({ where: { agentId: { in: agentIds } } });
      await prisma.printDevice.deleteMany({ where: { agentId: { in: agentIds } } });
      await prisma.printAgent.deleteMany({ where: { id: { in: agentIds } } });
    }
    await prisma.$disconnect();
  });

  it("issues a permanent token only after admin approval and app claim", async () => {
    const started = await startPrintPairing({ computerName: "Theken-PC" });
    expect(started.pairingCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(started.claimToken.startsWith("pbpc_")).toBe(true);

    await expect(pairingStatusForClaim(started.claimToken)).resolves.toMatchObject({ status: "pending" });
    await expect(completePrintPairing(started.claimToken)).rejects.toMatchObject({ code: "PAIRING_PENDING" });

    const approved = await approvePrintPairing(started.pairingCode);
    expect(approved.computerName).toBe("Theken-PC");
    await expect(pairingStatusForClaim(started.claimToken)).resolves.toMatchObject({ status: "approved" });

    const completed = await completePrintPairing(started.claimToken);
    expect(completed.token.startsWith("pbpa_")).toBe(true);
    agentIds.push(completed.agent.id);
    await expect(authenticatePrintAgent(completed.token)).resolves.toMatchObject({ id: completed.agent.id });

    await expect(completePrintPairing(started.claimToken)).rejects.toMatchObject({ code: "PAIRING_USED" });
    await expect(approvePrintPairing("ZZZZ-ZZZZ")).rejects.toMatchObject({ status: 404 });
  });

  it("rejects revoked agent tokens after pairing", async () => {
    const started = await startPrintPairing({ computerName: "Lager-PC" });
    await approvePrintPairing(started.pairingCode);
    const completed = await completePrintPairing(started.claimToken);
    agentIds.push(completed.agent.id);
    await revokePrintAgent(completed.agent.id);
    await expect(authenticatePrintAgent(completed.token)).rejects.toMatchObject({ status: 401 });
  });
});
