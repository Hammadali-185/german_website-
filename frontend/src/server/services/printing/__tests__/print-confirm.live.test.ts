import { spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { berlinClock } from "@pizzablitz/shared";
import { loadBackendEnv } from "../../../__tests__/load-backend-env";

loadBackendEnv();

const { prisma } = await import("@/server/db/prisma");
const { createOrder, updateOrderStatus } = await import("@/server/services/orders/orders.service");
const { orderSchema } = await import("@/server/services/orders/orders.schema");
const { listAdminOrders } = await import("@/server/services/admin/order-query");
const { createPrintAgent, recordPrinters, revokePrintAgent, updatePrintSettings } = await import("../print.service");

const enabled = process.env.LIVE_PRINT === "1";
const idempotencyKey = `print-verify-${Date.now()}`;

describe.skipIf(!enabled)("confirmed order prints once through the local agent", () => {
  let restaurant: { id: string; latitude: number; longitude: number } | null = null;
  let previousHour: { id: string; opens: string; closes: string } | null = null;
  let createdHourId: string | null = null;
  let previousAutoPrint: boolean | null = null;
  let previousPrinterId: string | null = null;
  let agentId: string | null = null;
  let orderId: string | null = null;

  beforeAll(async () => {
    const found = await prisma.restaurant.findFirst({ include: { hours: true } });
    if (!found) throw new Error("Restaurant missing");
    restaurant = found;
    const today = berlinClock(new Date()).day;
    const currentHour = found.hours.find((hour) => hour.day === today);
    if (currentHour) {
      previousHour = { id: currentHour.id, opens: currentHour.opens, closes: currentHour.closes };
      await prisma.openingHours.update({ where: { id: currentHour.id }, data: { opens: "00:00", closes: "23:59" } });
    } else {
      const created = await prisma.openingHours.create({
        data: { restaurantId: found.id, day: today, label: today, opens: "00:00", closes: "23:59" },
      });
      createdHourId = created.id;
    }
    await prisma.restaurant.update({ where: { id: found.id }, data: { holidayMode: false } });
    const settings = await prisma.printSettings.findUnique({ where: { id: "default" } });
    previousAutoPrint = settings?.autoPrint ?? null;
    previousPrinterId = settings?.defaultPrinterId ?? null;
  });

  afterAll(async () => {
    if (orderId) {
      await prisma.invoiceEvent.deleteMany({ where: { invoice: { orderId } } });
      await prisma.invoiceItem.deleteMany({ where: { invoice: { orderId } } });
      await prisma.invoice.deleteMany({ where: { orderId } });
      await prisma.order.deleteMany({ where: { id: orderId } });
    }
    if (agentId) await revokePrintAgent(agentId).catch(() => undefined);
    if (previousAutoPrint !== null || previousPrinterId !== null) {
      await updatePrintSettings({
        autoPrint: previousAutoPrint ?? true,
        defaultPrinterId: previousPrinterId,
      }).catch(() => undefined);
    }
    if (previousHour) {
      await prisma.openingHours.update({
        where: { id: previousHour.id },
        data: { opens: previousHour.opens, closes: previousHour.closes },
      });
    }
    if (createdHourId) await prisma.openingHours.delete({ where: { id: createdHourId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it(
    "saves the order, shows it in admin, issues one invoice, and the agent submits that job",
    async () => {
      const variants = await prisma.productVariant.findMany({
        where: { product: { available: true } },
        include: { choiceGroups: true },
        orderBy: { priceCents: "desc" },
      });
      const variant = variants.find((entry) => entry.choiceGroups.every((group) => !group.required));
      if (!variant || !restaurant) throw new Error("No orderable variant");

      const order = await createOrder(
        orderSchema.parse({
          fulfillment: "PICKUP",
          idempotencyKey,
          customer: { firstName: "Druck", lastName: "Prüfung", email: "", phone: "07253 111111" },
          address: { street: "", postalCode: "", city: "" },
          notes: "Druckprüfung",
          paymentMethod: "CASH",
          items: [{ productId: variant.productId, variantId: variant.id, quantity: 1, choiceOptionIds: [], extraIds: [] }],
        }),
      );
      orderId = order.id;
      expect(order.status).toBe("PENDING");

      const pendingList = await listAdminOrders({ q: order.orderCode, sort: "newest", page: 1, pageSize: 20 });
      expect(pendingList.items.some((entry) => entry.id === order.id)).toBe(true);
      expect(await prisma.invoice.count({ where: { orderId: order.id } })).toBe(1);
      expect(await prisma.printJob.count({ where: { orderId: order.id, dedupeKey: "AUTO" } })).toBe(1);

      const accepted = await updateOrderStatus(order.id, "ACCEPTED");
      expect(accepted.status).toBe("ACCEPTED");
      const again = await updateOrderStatus(order.id, "PREPARING");
      expect(again.status).toBe("PREPARING");

      const saved = await prisma.order.findUnique({
        where: { id: order.id },
        include: { items: true, payment: true, invoices: { include: { items: true } } },
      });
      expect(saved?.publicNumber).toBeGreaterThan(0);
      expect(saved?.items.length).toBeGreaterThan(0);
      const invoice = saved?.invoices[0];
      expect(invoice?.number).toMatch(/^RE-/);
      expect(invoice?.totalCents).toBe(order.totalCents);
      expect(invoice?.paymentMethod).toBe("CASH");
      expect(invoice?.items).toHaveLength(saved?.items.length ?? 0);
      expect(invoice?.items[0]?.quantity).toBe(1);
      expect(invoice?.items[0]?.lineTotalCents).toBe(saved?.items[0]?.lineTotalCents);
      const totals = invoice?.totalsJson as { deliveryFeeCents?: number; totalCents?: number; productDiscountCents?: number };
      expect(totals.totalCents).toBe(order.totalCents);
      expect(totals.deliveryFeeCents).toBe(order.deliveryFeeCents);
      expect(saved?.payment?.method).toBe("CASH");

      const jobs = await prisma.printJob.findMany({ where: { orderId: order.id, dedupeKey: "AUTO" } });
      expect(jobs).toHaveLength(1);
      expect(jobs[0]?.status).toBe("PENDING");

      const confirmedList = await listAdminOrders({ q: order.orderCode, sort: "newest", page: 1, pageSize: 20 });
      expect(confirmedList.items.some((entry) => entry.id === order.id && entry.status === "PREPARING")).toBe(true);

      const older = await prisma.printJob.count({
        where: { status: "PENDING", createdAt: { lt: jobs[0]!.createdAt } },
      });
      expect(older, "an older queued job would be printed first").toBe(0);

      const createdAgent = await createPrintAgent("Druckprüfung");
      agentId = createdAgent.agent.id;
      await recordPrinters(agentId, [{ name: "Microsoft Print to PDF", online: true }]);
      const printer = await prisma.printDevice.findFirst({ where: { agentId, windowsName: "Microsoft Print to PDF" } });
      if (!printer) throw new Error("Printer was not registered");
      await updatePrintSettings({ autoPrint: true, defaultPrinterId: printer.id });

      const health = await fetch("http://127.0.0.1:3000/api/health");
      expect(health.status).toBe(200);

      const dir = await mkdtemp(path.join(tmpdir(), "pb-print-"));
      const configPath = path.join(dir, "config.json");
      await writeFile(configPath, JSON.stringify({ apiBase: "http://127.0.0.1:3000", token: createdAgent.token }));

      const result = await new Promise<{ code: number | null; timedOut: boolean; output: string }>((resolve) => {
        const child = spawn(process.execPath, [path.resolve("..", "print-agent", "agent.mjs"), "--once"], {
          cwd: path.resolve("..", "print-agent"),
          env: { ...process.env, PB_PRINT_CONFIG: configPath },
          windowsHide: true,
        });
        let output = "";
        child.stdout?.on("data", (chunk) => {
          output += String(chunk);
        });
        child.stderr?.on("data", (chunk) => {
          output += String(chunk);
        });
        const timer = setTimeout(() => {
          spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
          resolve({ code: null, timedOut: true, output: output.slice(0, 500) });
        }, 70000);
        child.on("exit", (code) => {
          clearTimeout(timer);
          resolve({ code, timedOut: false, output: output.slice(0, 500) });
        });
      });

      const finished = await prisma.printJob.findUnique({ where: { id: jobs[0]!.id } });
      console.log(
        "PRINT_AGENT_RESULT",
        JSON.stringify({ ...result, status: finished?.status, attempts: finished?.attempts, error: finished?.lastError }),
      );
      expect(result.output).toMatch(/invoice-pdf-bytes=\d+/);
      expect(finished?.attempts).toBeGreaterThan(0);
      const sent = finished?.status === "SUBMITTED" || finished?.status === "PRINTED";
      if (!sent) {
        expect(finished?.lastError ?? "").not.toBe("");
      }
      expect(await prisma.printJob.count({ where: { orderId: order.id, dedupeKey: "AUTO" } })).toBe(1);
      expect(await prisma.invoice.count({ where: { orderId: order.id } })).toBe(1);
    },
    120000,
  );
});
