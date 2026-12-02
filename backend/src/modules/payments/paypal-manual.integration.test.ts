import "../../config/load-env.js";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "../../database/prisma.js";
import { hashToken, newToken } from "../../utils/password.js";
import { describePaymentMethods } from "./payment-methods.js";
import {
  assertValidPaypalTransactionId,
  markPaypalPaymentFailed,
  submitPaypalTransactionId,
  verifyPaypalPayment,
} from "./paypal-manual.service.js";
import { collectCashPayment } from "../orders/orders.service.js";

describe("manual PayPal payment", () => {
  const stamp = `paypal-${Date.now()}`;
  const keys = ["pending", "cash", "dup-a", "dup-b", "fail"].map((name) => `${stamp}-${name}`);
  const createdIds: string[] = [];

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { idempotencyKey: { in: keys } } });
    await prisma.$disconnect();
  });

  async function createPaypalOrder(key: string, trackingToken = newToken()) {
    const order = await prisma.order.create({
      data: {
        fulfillment: "PICKUP",
        status: "PENDING",
        customerFirstName: "Pay",
        customerLastName: stamp,
        customerPhone: "07253000999",
        subtotalCents: 2500,
        deliveryFeeCents: 0,
        totalCents: 2500,
        minimumOrderCents: 0,
        idempotencyKey: key,
        trackingTokenHash: hashToken(trackingToken),
        payment: { create: { method: "PAYPAL", status: "PENDING" } },
      },
    });
    createdIds.push(order.id);
    return { order, trackingToken };
  }

  it("exposes PayPal only when a receiver email is configured", () => {
    const offline = describePaymentMethods({ paypalReceiverEmail: "", card: false, sofort: false });
    expect(offline.find((method) => method.method === "PAYPAL")?.available).toBe(false);
    const online = describePaymentMethods({
      paypalReceiverEmail: "Ranaadeelahmad1651@gmail.com",
      card: false,
      sofort: false,
    });
    const paypal = online.find((method) => method.method === "PAYPAL");
    expect(paypal?.available).toBe(true);
    expect(paypal?.mode).toBe("manual");
    expect(paypal?.receiverEmail).toBe("Ranaadeelahmad1651@gmail.com");
  });

  it("validates transaction ids", () => {
    expect(() => assertValidPaypalTransactionId("short")).toThrow();
    expect(assertValidPaypalTransactionId("1AB23456CD789012E")).toBe("1AB23456CD789012E");
  });

  it("lets a customer submit a reference without marking the order paid", async () => {
    const admin = await prisma.user.findFirst({ where: { role: "ADMIN" } });
    expect(admin).toBeTruthy();
    const { order, trackingToken } = await createPaypalOrder(keys[0]);
    const submitted = await submitPaypalTransactionId({
      trackingToken,
      transactionId: `TXN-${stamp}-1`,
    });
    expect(submitted.payment?.status).toBe("PENDING");
    expect(submitted.payment?.providerReference).toBe(`TXN-${stamp}-1`);
    expect(submitted.paypalPayment?.amountCents).toBe(2500);
    expect(submitted.paypalPayment?.status).toBe("PENDING");

    const verified = await verifyPaypalPayment(order.id, admin!.id);
    expect(verified.payment?.status).toBe("PAID");
    expect(verified.payment?.paidAt).toBeTruthy();
    expect(verified.payment?.verifiedAt).toBeTruthy();
    expect(verified.payment?.verifiedByUserId).toBe(admin!.id);

    const again = await verifyPaypalPayment(order.id, admin!.id);
    expect(again.payment?.paidAt?.toISOString()).toBe(verified.payment?.paidAt?.toISOString());

    await expect(
      submitPaypalTransactionId({ trackingToken, transactionId: `TXN-${stamp}-2` }),
    ).rejects.toMatchObject({ code: "ALREADY_PAID" });
  });

  it("rejects cash collection for PayPal and blocks duplicate transaction ids", async () => {
    const { order } = await createPaypalOrder(keys[1]);
    await expect(collectCashPayment(order.id)).rejects.toMatchObject({ code: "CASH_ONLY" });

    const first = await createPaypalOrder(keys[2]);
    const second = await createPaypalOrder(keys[3]);
    await submitPaypalTransactionId({ trackingToken: first.trackingToken, transactionId: `TXN-${stamp}-DUP` });
    await expect(
      submitPaypalTransactionId({ trackingToken: second.trackingToken, transactionId: `TXN-${stamp}-DUP` }),
    ).rejects.toMatchObject({ code: "REFERENCE_TAKEN" });
  });

  it("allows admin to mark a PayPal payment failed without customer self-pay", async () => {
    const admin = await prisma.user.findFirst({ where: { role: "ADMIN" } });
    const { order, trackingToken } = await createPaypalOrder(keys[4]);
    await submitPaypalTransactionId({ trackingToken, transactionId: `TXN-${stamp}-FAIL` });
    const failed = await markPaypalPaymentFailed(order.id, admin!.id);
    expect(failed.payment?.status).toBe("FAILED");
    await expect(
      submitPaypalTransactionId({ trackingToken, transactionId: `TXN-${stamp}-FAIL2` }),
    ).rejects.toMatchObject({ code: "PAYMENT_FAILED" });
  });
});
