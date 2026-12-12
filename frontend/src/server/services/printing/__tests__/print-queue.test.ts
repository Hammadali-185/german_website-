import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBackendEnv } from "../../../__tests__/load-backend-env";

loadBackendEnv();

const { prisma } = await import("@/server/db/prisma");
const { renderInvoicePdf } = await import("../../invoices/invoice-pdf");
const { ensurePrintStorage } = await import("../print-schema");
const {
  authenticatePrintAgent,
  claimNextJob,
  createPrintAgent,
  invoiceForPrintClaim,
  jobDocument,
  printOrder,
  processCheckoutPrint,
  queueConfirmedPrint,
  receiptForClaim,
  queueTestPage,
  recordPrinters,
  recoverAbandonedJobs,
  reportJob,
  revokePrintAgent,
  rotatePrintAgent,
  updatePrintSettings,
} = await import("../print.service");

const orderIds: string[] = [];
const agentIds: string[] = [];
let previousAuto = false;
let previousPrinter: string | null = null;

const sample = {
  number: "RE-2026-0001",
  kind: "INVOICE" as const,
  status: "ISSUED" as const,
  orderPublicNumber: 20,
  issuedAt: new Date("2026-12-06T12:00:00Z"),
  customerName: "Jörg Maß",
  customerEmail: "joerg@example.com",
  paymentMethod: "CASH",
  paymentStatus: "UNPAID",
  taxNote: "Eine Umsatzsteuer-Aufschlüsselung ist nicht hinterlegt.",
  businessJson: { tradeName: "Pizza Blitz", street: "Kuhngasse 1", postalCode: "76684", city: "Östringen", paymentTerms: "Zahlbar bei Übergabe." },
  customerJson: { street: "Hauptstraße 2", postalCode: "76684", city: "Östringen", fulfillment: "DELIVERY", phone: "07253 26560" },
  totalsJson: {
    originalSubtotalCents: 2000,
    productDiscountCents: 300,
    subtotalCents: 1700,
    discountCents: 0,
    deliveryFeeCents: 250,
    totalCents: 1950,
    amountPaidCents: 0,
    balanceCents: 1950,
  },
  paymentJson: {},
  items: [
    {
      position: 1,
      description: "Pizza Käse\n32 cm\nExtra Käse\n15 % Rabatt, statt 20,00 €",
      quantity: 2,
      unitPriceCents: 1700,
      lineTotalCents: 3400,
    },
  ],
};

async function makeOrder(notes: string, status: "PENDING" | "ACCEPTED" = "ACCEPTED") {
  const order = await prisma.order.create({
    data: {
      status,
      fulfillment: "DELIVERY",
      customerFirstName: "Jörg",
      customerLastName: "Maß",
      customerEmail: "print-qa@example.com",
      customerPhone: "0000",
      notes,
      idempotencyKey: `print-test-${crypto.randomUUID()}`,
      street: "Hauptstraße 2",
      postalCode: "76684",
      city: "Östringen",
      subtotalCents: 1700,
      productDiscountCents: 300,
      deliveryFeeCents: 250,
      totalCents: 1950,
      minimumOrderCents: 0,
      items: {
        create: {
          sku: "QA",
          productName: "Pizza Käse",
          variantLabel: "32 cm",
          variantDetail: "",
          unitPriceCents: 1700,
          originalUnitPriceCents: 2000,
          discountPercent: 15,
          productDiscountCents: 300,
          quantity: 1,
          lineTotalCents: 1700,
          customizationJson: { extras: [{ name: "Extra Käse", priceCents: 100 }] },
        },
      },
      payment: { create: { method: "CASH", status: "UNPAID" } },
    },
  });
  orderIds.push(order.id);
  await prisma.printIntent.create({ data: { orderId: order.id, dedupeKey: "AUTO" } });
  return order;
}

let previousPaper: "A4" | "ROLL_80" | "ROLL_58" = "ROLL_80";

describe("automatic thermal receipt print queue", () => {
  beforeAll(async () => {
    await ensurePrintStorage();
    const settings = await prisma.printSettings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
    previousAuto = settings.autoPrint;
    previousPrinter = settings.defaultPrinterId;
    previousPaper = settings.paper === "ROLL_58" || settings.paper === "A4" ? settings.paper : "ROLL_80";
    await updatePrintSettings({ autoPrint: true, defaultPrinterId: null, paper: "ROLL_80" });
  });

  afterAll(async () => {
    await prisma.printJob.deleteMany({ where: { OR: [{ orderId: { in: orderIds } }, { invoiceId: null, dedupeKey: { startsWith: "TEST:" } }] } });
    await prisma.invoiceEvent.deleteMany({ where: { invoice: { orderId: { in: orderIds } } } });
    await prisma.invoiceItem.deleteMany({ where: { invoice: { orderId: { in: orderIds } } } });
    await prisma.invoice.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.printIntent.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    if (agentIds.length) await prisma.printAgent.deleteMany({ where: { id: { in: agentIds } } });
    await prisma.printSettings
      .update({
        where: { id: "default" },
        data: {
          autoPrint: previousAuto,
          defaultPrinterId: previousPrinter,
          paper: previousPaper === "A4" ? "ROLL_80" : previousPaper,
          printerModel: "VRETTI_V330M",
        },
      })
      .catch(() => undefined);
    await prisma.$disconnect();
  });

  it("keeps the existing A4 PDF generator unchanged", async () => {
    const a4 = await renderInvoicePdf(sample);
    expect(a4.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("prints a placed order once, without an admin status change", async () => {
    const pending = await makeOrder("placed", "PENDING");
    const first = await queueConfirmedPrint(pending.id);
    const second = await queueConfirmedPrint(pending.id);
    expect(first).toMatchObject({ invoiceId: expect.any(String) });
    expect(second).toMatchObject({ skipped: "done" });
    expect(await prisma.invoice.count({ where: { orderId: pending.id } })).toBe(1);
    expect(await prisma.printJob.count({ where: { orderId: pending.id, dedupeKey: "AUTO" } })).toBe(1);
    expect(await prisma.printJob.count({ where: { orderId: pending.id, dedupeKey: "AUTO-2" } })).toBe(1);
    await prisma.order.update({ where: { id: pending.id }, data: { status: "ACCEPTED" } });
    expect(await queueConfirmedPrint(pending.id)).toMatchObject({ skipped: "done" });
    expect(await prisma.printJob.count({ where: { orderId: pending.id } })).toBe(2);
  });

  it("queues one automatic job after the order exists and does not duplicate it", async () => {
    const order = await makeOrder("print queue");
    const started = performance.now();
    const first = await processCheckoutPrint(order.id);
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(5000);
    expect(first).toMatchObject({ invoiceId: expect.any(String) });
    const again = await processCheckoutPrint(order.id);
    expect(again).toMatchObject({ skipped: "done" });
    const jobs = await prisma.printJob.findMany({ where: { orderId: order.id, dedupeKey: { in: ["AUTO", "AUTO-2"] } }, orderBy: { dedupeKey: "asc" } });
    expect(jobs.map((job) => job.dedupeKey)).toEqual(["AUTO", "AUTO-2"]);
    expect(jobs.every((job) => job.status === "PENDING" && job.paper === "ROLL_80")).toBe(true);
    const invoice = await prisma.invoice.findFirstOrThrow({ where: { orderId: order.id } });
    expect(invoice.number).toMatch(/^RE-/);
    console.log("PRINT_QUEUE_MS", JSON.stringify({ invoiceAndJob: Math.round(elapsed) }));
  });

  it("does not queue a new job while automatic printing is off, and keeps an existing job", async () => {
    const queued = await makeOrder("already queued");
    await queueConfirmedPrint(queued.id);
    const existing = await prisma.printJob.findFirstOrThrow({ where: { orderId: queued.id, dedupeKey: "AUTO" } });
    try {
      await updatePrintSettings({ autoPrint: false, defaultPrinterId: null });
      const held = await makeOrder("printing off");
      const result = await queueConfirmedPrint(held.id);
      expect(result).toMatchObject({ invoiceId: expect.any(String) });
      expect(await prisma.invoice.count({ where: { orderId: held.id } })).toBe(1);
      expect(await prisma.printJob.count({ where: { orderId: held.id } })).toBe(0);
      expect((await prisma.printJob.findUnique({ where: { id: existing.id } }))?.status).toBe("PENDING");
      await updatePrintSettings({ autoPrint: true, defaultPrinterId: null });
      expect(await queueConfirmedPrint(held.id)).toMatchObject({ skipped: "done" });
      expect(await prisma.printJob.count({ where: { orderId: held.id } })).toBe(0);
      expect(await prisma.invoice.count({ where: { orderId: held.id } })).toBe(1);
    } finally {
      await updatePrintSettings({ autoPrint: true, defaultPrinterId: null });
    }
  });

  it("sends the job to the connected printer and skips print-to-pdf", async () => {
    const created = await createPrintAgent("Theke");
    agentIds.push(created.agent.id);
    try {
      await updatePrintSettings({ autoPrint: true, defaultPrinterId: null });
      await recordPrinters(created.agent.id, [{ name: "Microsoft Print to PDF", online: true, preferred: true }]);
      const order = await makeOrder("connected printer");
      await queueConfirmedPrint(order.id);
      expect(await claimNextJob(created.agent.id)).toMatchObject({ waiting: "NO_PRINTER" });
      await recordPrinters(created.agent.id, [
        { name: "Microsoft Print to PDF", online: true },
        { name: "Küchendrucker", online: true, preferred: true },
      ]);
      await prisma.printJob.updateMany({
        where: { status: "PENDING", NOT: { orderId: order.id } },
        data: { status: "FAILED", lastError: "Testisolation." },
      });
      const claimed = await claimNextJob(created.agent.id);
      expect(claimed.job?.printerName).toBe("Küchendrucker");
      expect(claimed.job?.id).toBeTruthy();
      const saved = await prisma.printJob.findFirstOrThrow({ where: { orderId: order.id, dedupeKey: "AUTO" }, include: { printer: true } });
      expect(saved.printer?.windowsName).toBe("Küchendrucker");
    } finally {
      await updatePrintSettings({ autoPrint: true, defaultPrinterId: null });
    }
  });

  it("leaves the order invoice queued when no printer is selected", async () => {
    const order = await makeOrder("offline printer");
    await processCheckoutPrint(order.id);
    const waiting = await claimNextJob("missing-agent");
    expect(waiting.waiting).toBe("NO_PRINTER");
    const job = await prisma.printJob.findFirstOrThrow({ where: { orderId: order.id, dedupeKey: "AUTO" } });
    expect(job.status).toBe("PENDING");
  });

  it("rejects unknown and revoked agents, then accepts a rotated token", async () => {
    await expect(authenticatePrintAgent("pbpa_not-a-real-token")).rejects.toMatchObject({ status: 401 });
    const created = await createPrintAgent("QA Kasse");
    agentIds.push(created.agent.id);
    const agent = await authenticatePrintAgent(created.token);
    expect(agent.id).toBe(created.agent.id);
    await revokePrintAgent(created.agent.id);
    await expect(authenticatePrintAgent(created.token)).rejects.toMatchObject({ status: 401 });
    const rotated = await rotatePrintAgent(created.agent.id);
    await expect(authenticatePrintAgent(created.token)).rejects.toMatchObject({ status: 401 });
    await expect(authenticatePrintAgent(rotated.token)).resolves.toMatchObject({ id: created.agent.id });
  });

  it("claims distinct jobs, records submission separately from spooler completion, and retries failures", async () => {
    const created = await createPrintAgent("QA Drucker");
    agentIds.push(created.agent.id);
    await recordPrinters(created.agent.id, [{ name: "QA Laser", online: true }]);
    const printer = await prisma.printDevice.findFirstOrThrow({ where: { agentId: created.agent.id, windowsName: "QA Laser" } });
    await updatePrintSettings({ autoPrint: true, defaultPrinterId: printer.id });
    const orders = await Promise.all([makeOrder("burst-a"), makeOrder("burst-b"), makeOrder("burst-c")]);
    await Promise.all(orders.map((order) => processCheckoutPrint(order.id)));
    await prisma.printJob.updateMany({
      where: { status: "PENDING", NOT: { orderId: { in: orders.map((order) => order.id) } } },
      data: { status: "FAILED", lastError: "Testisolation." },
    });
    const claimed = await Promise.all([claimNextJob(created.agent.id), claimNextJob(created.agent.id), claimNextJob(created.agent.id)]);
    const ids = claimed.map((entry) => entry.job?.id);
    expect(new Set(ids).size).toBe(3);
    expect(claimed.every((entry) => entry.job?.paper === "ROLL_80")).toBe(true);
    expect(claimed.every((entry) => entry.job?.mode === "ESCPOS")).toBe(true);
    expect(claimed.every((entry) => entry.job?.printerName === "QA Laser")).toBe(true);
    const first = claimed[0]!.job!;
    expect(first.receiptPath).toContain(`/api/print-agent/jobs/${first.id}/receipt`);
    const receipt = await receiptForClaim(created.agent.id, first.id, first.claimToken);
    const receiptText = receipt.lines.map((line) => line.text).join("\n");
    expect(receipt.widthChars).toBe(48);
    expect(receiptText).toContain("Jörg Maß");
    expect(receiptText).toContain("+ Extra Käse");
    expect(receiptText).toMatch(/Summe:\s+19,50/);
    await expect(receiptForClaim("someone-else", first.id, first.claimToken)).rejects.toMatchObject({ status: 404 });
    await expect(receiptForClaim(created.agent.id, first.id, "wrong-claim")).rejects.toMatchObject({ status: 404 });
    const file = await jobDocument(created.agent.id, first.id, first.claimToken);
    expect(file.pagePath).toContain(`/agent-receipt/${first.id}`);
    expect(file.pagePath).not.toContain("/agent-invoice/");
    const sheet = await invoiceForPrintClaim(first.id, first.claimToken);
    expect(sheet?.customerName).toBe("Jörg Maß");
    expect(sheet?.items[0]?.description).toContain("Pizza Käse");
    expect(sheet?.items[0]?.description).toContain("Extra Käse");
    expect(sheet?.totalsJson.deliveryFeeCents).toBeGreaterThan(0);
    await expect(jobDocument("someone-else", first.id, first.claimToken)).rejects.toMatchObject({ status: 404 });
    const submitted = await reportJob(created.agent.id, first.id, { claimToken: first.claimToken, outcome: "SUBMITTED" });
    expect(submitted.status).toBe("SUBMITTED");
    expect(submitted.printedAt).toBeNull();
    const printed = await reportJob(created.agent.id, first.id, { claimToken: first.claimToken, outcome: "SPOOLER_COMPLETED" });
    expect(printed.status).toBe("PRINTED");
    const failed = claimed[1]!.job!;
    const retried = await reportJob(created.agent.id, failed.id, { claimToken: failed.claimToken, outcome: "FAILED", error: "Papierfach offen" });
    expect(retried.status).toBe("PENDING");
    expect(retried.lastError).toContain("Papierfach");
    const stuck = claimed[2]!.job!;
    await prisma.printJob.update({
      where: { id: stuck.id },
      data: { status: "PROCESSING", attempts: 5, maxAttempts: 5, processingStartedAt: new Date(Date.now() - 10 * 60_000) },
    });
    await recoverAbandonedJobs();
    const recovered = await prisma.printJob.findUniqueOrThrow({ where: { id: stuck.id } });
    expect(recovered.status).toBe("FAILED");
    const test = await queueTestPage(printer.id);
    expect(test.invoiceId).toBeNull();
    expect(test.status).toBe("PENDING");
    expect(test.paper).toBe("ROLL_80");

    await updatePrintSettings({ paper: "ROLL_58" });
    const narrow = await makeOrder("58mm receipt");
    await processCheckoutPrint(narrow.id);
    const narrowJob = await prisma.printJob.findFirstOrThrow({ where: { orderId: narrow.id, dedupeKey: "AUTO" } });
    expect(narrowJob.paper).toBe("ROLL_58");
    await updatePrintSettings({ paper: "ROLL_80" });
  });

  it("prints from the order screen using one invoice snapshot", async () => {
    const order = await makeOrder("manual order print", "PENDING");
    const invoiceOnly = await printOrder(order.id, "invoice");
    expect(invoiceOnly.job).toBeNull();
    const receipt = await printOrder(order.id, "receipt");
    expect(receipt.invoiceId).toBe(invoiceOnly.invoiceId);
    expect(receipt.job?.paper).toBe("ROLL_80");
    expect(receipt.job?.dedupeKey).toMatch(/^REPRINT:/);
    const again = await printOrder(order.id, "receipt");
    expect(again.job?.id).not.toBe(receipt.job?.id);
    expect(await prisma.invoice.count({ where: { orderId: order.id } })).toBe(1);
  });

  it("sends a leftover A4 job to the thermal printer as a readable receipt, not a shrunk A4 page", async () => {
    const created = await createPrintAgent("QA Legacy A4");
    agentIds.push(created.agent.id);
    await recordPrinters(created.agent.id, [{ name: "POS-80", online: true }]);
    const printer = await prisma.printDevice.findFirstOrThrow({ where: { agentId: created.agent.id, windowsName: "POS-80" } });
    await updatePrintSettings({ autoPrint: true, defaultPrinterId: printer.id, printerModel: "VRETTI_V330M" });
    const order = await makeOrder("legacy a4 job");
    await processCheckoutPrint(order.id);
    const job = await prisma.printJob.findFirstOrThrow({ where: { orderId: order.id, dedupeKey: "AUTO" } });
    await prisma.printJob.update({ where: { id: job.id }, data: { paper: "A4" } });
    await prisma.printJob.updateMany({
      where: { status: { in: ["PENDING", "PROCESSING"] }, NOT: { id: job.id } },
      data: { status: "FAILED", lastError: "Testisolation." },
    });

    const claimed = await claimNextJob(created.agent.id);
    expect(claimed.job?.id).toBe(job.id);
    expect(claimed.job?.mode).toBe("ESCPOS");
    expect(claimed.job?.paper).toBe("ROLL_80");
    expect(claimed.job?.receiptPath).toContain("/receipt");
    const receipt = await receiptForClaim(created.agent.id, job.id, claimed.job!.claimToken);
    expect(receipt.widthChars).toBe(48);
    expect(receipt.lines.every((line) => line.text.length <= 48)).toBe(true);

    const previousHeader = (await prisma.printSettings.findUniqueOrThrow({ where: { id: "default" } })).receiptHeader;
    try {
      await updatePrintSettings({ receiptHeader: "Pizzablitz Östringen Heimservice" });
      const branded = await receiptForClaim(created.agent.id, job.id, claimed.job!.claimToken);
      const header = branded.lines.filter((line) => line.double && line.align === "center").map((line) => line.text);
      expect(header).toEqual(["Pizzablitz Östringen", "Heimservice"]);
      const stored = await prisma.invoice.findUniqueOrThrow({ where: { id: job.invoiceId! } });
      expect((stored.businessJson as { tradeName?: string }).tradeName).not.toBe("Pizzablitz Östringen Heimservice");
    } finally {
      await updatePrintSettings({ receiptHeader: previousHeader });
    }
    await updatePrintSettings({ defaultPrinterId: null });
  });

  it("heartbeat replaces older pairings with the same computer name", async () => {
    const first = await createPrintAgent("DESKTOP-QA");
    agentIds.push(first.agent.id);
    await recordPrinters(first.agent.id, [{ name: "POS-80", online: true }]);
    const second = await createPrintAgent("DESKTOP-QA");
    agentIds.push(second.agent.id);
    await recordPrinters(second.agent.id, [{ name: "POS-80", online: true }]);
    expect((await prisma.printAgent.findUniqueOrThrow({ where: { id: first.agent.id } })).revokedAt).not.toBeNull();
    expect((await prisma.printAgent.findUniqueOrThrow({ where: { id: second.agent.id } })).revokedAt).toBeNull();
  });

  it("rejects saving or testing a printer when the computer or device is offline", async () => {
    const created = await createPrintAgent("QA Guard");
    agentIds.push(created.agent.id);
    await recordPrinters(created.agent.id, [{ name: "POS-80", online: true }]);
    const printer = await prisma.printDevice.findFirstOrThrow({ where: { agentId: created.agent.id, windowsName: "POS-80" } });
    await updatePrintSettings({ defaultPrinterId: printer.id });

    await recordPrinters(created.agent.id, [{ name: "POS-80", online: false }]);
    await expect(queueTestPage(printer.id)).rejects.toMatchObject({ code: "PRINTER_OFFLINE" });

    await prisma.printAgent.update({ where: { id: created.agent.id }, data: { lastSeenAt: new Date(Date.now() - 60 * 60_000) } });
    await expect(updatePrintSettings({ defaultPrinterId: printer.id })).rejects.toMatchObject({ code: "PRINTER_OFFLINE" });
    await expect(queueTestPage(printer.id)).rejects.toMatchObject({ code: "PRINTER_OFFLINE" });

    await updatePrintSettings({ defaultPrinterId: null });
  });

  it("keeps jobs pending while the saved printer is offline and prints after reconnection", async () => {
    const created = await createPrintAgent("QA Offline");
    agentIds.push(created.agent.id);
    await recordPrinters(created.agent.id, [{ name: "Vretti V330M", online: true }]);
    const printer = await prisma.printDevice.findFirstOrThrow({ where: { agentId: created.agent.id, windowsName: "Vretti V330M" } });
    await updatePrintSettings({ autoPrint: true, defaultPrinterId: printer.id, printerModel: "VRETTI_V330M" });
    const order = await makeOrder("offline then online");
    await processCheckoutPrint(order.id);
    await prisma.printJob.updateMany({
      where: { status: "PENDING", NOT: { orderId: order.id } },
      data: { status: "FAILED", lastError: "Testisolation." },
    });

    await recordPrinters(created.agent.id, [{ name: "Vretti V330M", online: false }]);
    expect(await claimNextJob(created.agent.id)).toMatchObject({ job: null, waiting: "NO_PRINTER" });
    const waiting = await prisma.printJob.findFirstOrThrow({ where: { orderId: order.id, dedupeKey: "AUTO" } });
    expect(waiting.status).toBe("PENDING");
    expect(waiting.attempts).toBe(0);

    const other = await createPrintAgent("QA Fremd-PC");
    agentIds.push(other.agent.id);
    await recordPrinters(other.agent.id, [{ name: "Büro Laser", online: true }]);
    expect((await prisma.printSettings.findUniqueOrThrow({ where: { id: "default" } })).defaultPrinterId).toBe(printer.id);
    expect(await claimNextJob(other.agent.id)).toMatchObject({ job: null, waiting: "NO_PRINTER" });

    await recordPrinters(created.agent.id, [{ name: "Vretti V330M", online: true }]);
    await recoverAbandonedJobs();
    await prisma.printJob.updateMany({
      where: { status: { in: ["PENDING", "PROCESSING"] }, NOT: { id: waiting.id } },
      data: { status: "FAILED", lastError: "Testisolation." },
    });
    const claimed = await claimNextJob(created.agent.id);
    expect(claimed.job?.id).toBe(waiting.id);
    expect(claimed.job?.printerName).toBe("Vretti V330M");
    expect(claimed.job?.mode).toBe("ESCPOS");
    await updatePrintSettings({ defaultPrinterId: null });
  });
});
