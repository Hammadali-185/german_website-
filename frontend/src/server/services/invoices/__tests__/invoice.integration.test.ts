import { afterAll, describe, expect, it } from "vitest";
import { loadBackendEnv } from "../../../__tests__/load-backend-env";

loadBackendEnv();

const { prisma } = await import("@/server/db/prisma");
const { issueInvoiceForOrder, creditInvoiceForOrder, syncInvoicePayment } = await import("../invoice.service");
const { renderInvoicePdf } = await import("../invoice-pdf");

const createdOrderIds: string[] = [];

async function makeOrder(input: { status: "PENDING" | "ACCEPTED"; method: "CASH" | "PAYPAL"; paymentStatus: "UNPAID" | "PENDING" | "PAID"; totalCents?: number }) {
  const total = input.totalCents ?? 1890;
  const order = await prisma.order.create({
    data: {
      status: input.status,
      fulfillment: "PICKUP",
      customerFirstName: "QA",
      customerLastName: "Rechnung",
      customerEmail: "qa-rechnung@example.com",
      customerPhone: "0000",
      notes: "[PB-QA] invoice",
      idempotencyKey: `pb-qa-invoice-${crypto.randomUUID()}`,
      subtotalCents: total,
      discountCents: 100,
      deliveryFeeCents: 0,
      totalCents: total - 100,
      minimumOrderCents: 0,
      items: {
        create: [
          {
            sku: "QA",
            productName: "Pizza Margherita",
            variantLabel: "32 cm",
            variantDetail: "",
            unitPriceCents: 0,
            quantity: 1,
            lineTotalCents: 0,
            customizationJson: {},
          },
          {
            sku: "QA2",
            productName: "Pizza Salami",
            variantLabel: "Groß",
            variantDetail: "extra Käse",
            unitPriceCents: 945,
            quantity: 2,
            lineTotalCents: total,
            customizationJson: { extras: [{ name: "Käse", quantity: 1 }] },
          },
        ],
      },
      payment: { create: { method: input.method, status: input.paymentStatus, paidAt: input.paymentStatus === "PAID" ? new Date() : null } },
    },
  });
  createdOrderIds.push(order.id);
  return order;
}

describe("invoice persistence", () => {
  afterAll(async () => {
    if (!createdOrderIds.length) return;
    await prisma.invoiceEvent.deleteMany({ where: { invoice: { orderId: { in: createdOrderIds } } } });
    await prisma.invoiceItem.deleteMany({ where: { invoice: { orderId: { in: createdOrderIds } } } });
    await prisma.invoice.deleteMany({ where: { orderId: { in: createdOrderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
    await prisma.$disconnect();
  });

  it("issues one stable invoice and does not treat pending PayPal as paid", async () => {
    const cash = await makeOrder({ status: "ACCEPTED", method: "CASH", paymentStatus: "UNPAID" });
    const first = await issueInvoiceForOrder(cash.id);
    const second = await issueInvoiceForOrder(cash.id);
    expect(second.id).toBe(first.id);
    expect(second.number).toBe(first.number);
    expect(second.items).toHaveLength(2);
    expect(second.totalCents).toBe(cash.totalCents);
    expect(second.paymentStatus).toBe("UNPAID");
    expect((second.totalsJson as { amountPaidCents: number }).amountPaidCents).toBe(0);
    expect(second.taxNote).toContain("nicht hinterlegt");

    await prisma.payment.update({ where: { orderId: cash.id }, data: { status: "PAID", paidAt: new Date() } });
    const paid = await syncInvoicePayment(cash.id);
    expect(paid?.paymentStatus).toBe("PAID");
    expect(paid?.number).toBe(first.number);
    expect(paid?.totalCents).toBe(first.totalCents);

    const paypal = await makeOrder({ status: "ACCEPTED", method: "PAYPAL", paymentStatus: "PENDING" });
    const paypalInvoice = await issueInvoiceForOrder(paypal.id);
    expect(paypalInvoice.paymentStatus).toBe("PENDING");
    expect((paypalInvoice.totalsJson as { balanceCents: number }).balanceCents).toBe(paypalInvoice.totalCents);

    const pdf = await renderInvoicePdf(first);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    const { PDFDocument } = await import("pdf-lib");
    const loaded = await PDFDocument.load(pdf);
    expect(loaded.getTitle()).toBe(first.number);
    expect(loaded.getPageCount()).toBeGreaterThan(0);
  });

  it("refuses a pending order and credits a cancelled invoice without changing the original number", async () => {
    const pending = await makeOrder({ status: "PENDING", method: "CASH", paymentStatus: "UNPAID" });
    await expect(issueInvoiceForOrder(pending.id)).rejects.toMatchObject({ code: "INVOICE_STAGE" });

    const accepted = await makeOrder({ status: "ACCEPTED", method: "CASH", paymentStatus: "UNPAID" });
    const original = await issueInvoiceForOrder(accepted.id);
    await prisma.order.update({ where: { id: accepted.id }, data: { status: "CANCELLED", totalCents: 1 } });
    const credit = await creditInvoiceForOrder(accepted.id);
    const again = await creditInvoiceForOrder(accepted.id);
    const stored = await prisma.invoice.findUnique({ where: { id: original.id } });
    expect(credit?.kind).toBe("CREDIT_NOTE");
    expect(again?.id).toBe(credit?.id);
    expect(stored?.number).toBe(original.number);
    expect(stored?.totalCents).toBe(original.totalCents);
    expect(stored?.status).toBe("CANCELLED");
    expect(credit?.totalCents).toBe(-original.totalCents);
  });
});
