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
const { authenticatePrintAgent, claimNextJob, queueTestPage, recordPrinters, revokePrintAgent, updatePrintSettings } = await import(
  "../print.service"
);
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

  it("re-pairing the same PC replaces the old entry and keeps printing on the saved POS printer", async () => {
    const name = `QA-Kasse-${Date.now()}`;
    const pair = async () => {
      const started = await startPrintPairing({ computerName: name });
      await approvePrintPairing(started.pairingCode);
      const completed = await completePrintPairing(started.claimToken);
      agentIds.push(completed.agent.id);
      return completed;
    };
    const settings = await prisma.printSettings.findUniqueOrThrow({ where: { id: "default" } });
    try {
      const first = await pair();
      await recordPrinters(first.agent.id, [{ name: "POS-80", online: true }]);
      const oldDevice = await prisma.printDevice.findFirstOrThrow({ where: { agentId: first.agent.id, windowsName: "POS-80" } });
      await updatePrintSettings({ defaultPrinterId: oldDevice.id });

      const second = await pair();
      await expect(authenticatePrintAgent(first.token)).rejects.toMatchObject({ status: 401 });
      await recordPrinters(second.agent.id, [{ name: "POS-80", online: true }]);
      const newDevice = await prisma.printDevice.findFirstOrThrow({ where: { agentId: second.agent.id, windowsName: "POS-80" } });
      expect((await prisma.printSettings.findUniqueOrThrow({ where: { id: "default" } })).defaultPrinterId).toBe(newDevice.id);

      await prisma.printJob.updateMany({ where: { status: { in: ["PENDING", "PROCESSING"] } }, data: { status: "FAILED", lastError: "Testisolation." } });
      const test = await queueTestPage(newDevice.id);
      const claimed = await claimNextJob(second.agent.id);
      expect(claimed.job?.id).toBe(test.id);
      expect(claimed.job?.printerName).toBe("POS-80");
      await prisma.printJob.delete({ where: { id: test.id } });
    } finally {
      await prisma.printSettings.update({
        where: { id: "default" },
        data: { defaultPrinterId: settings.defaultPrinterId, autoPrint: settings.autoPrint },
      });
    }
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
