import type { PaymentMethod } from "@prisma/client";
import { env } from "../../config/env.js";
import { HttpError } from "../../utils/http.js";
import { describePaymentMethods } from "./payment-methods.js";

export function paypalReceiverEmail() {
  return env.PAYPAL_RECEIVER_EMAIL.trim();
}

export function paymentMethods() {
  return describePaymentMethods({
    paypalReceiverEmail: paypalReceiverEmail(),
    card: Boolean(env.STRIPE_SECRET_KEY),
    sofort: Boolean(env.SOFORT_API_KEY),
  });
}

export function assertPaymentReady(method: PaymentMethod) {
  const found = paymentMethods().find((entry) => entry.method === method);
  if (!found?.available) {
    throw new HttpError(503, found?.reason ?? "Diese Zahlungsart ist nicht konfiguriert.", "PAYMENT_NOT_CONFIGURED");
  }
}

export function paypalManualInstructions(amountCents: number) {
  const receiverEmail = paypalReceiverEmail();
  if (!receiverEmail) {
    throw new HttpError(503, "PayPal-Empfängeradresse fehlt.", "PAYMENT_NOT_CONFIGURED");
  }
  return {
    mode: "manual" as const,
    receiverEmail,
    currency: "EUR" as const,
    amountCents,
    note: "Bitte den angezeigten Betrag per PayPal an die Empfängeradresse senden. Die Bestellung gilt erst nach manueller Prüfung durch das Restaurant als bezahlt.",
  };
}
