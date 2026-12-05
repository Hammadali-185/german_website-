import type { PaymentMethod } from "@prisma/client";
import { env } from "@/server/config/env";
import { HttpError } from "@/server/utils/http";
import { describePaymentMethods } from "./payment-methods.js";

export function paypalReceiverEmail() {
  return env.PAYPAL_RECEIVER_EMAIL.trim();
}

export function paypalMeUsername() {
  return env.PAYPAL_ME_USERNAME.trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?paypal\.me\//i, "");
}

export function paypalConfiguredPaymentLink() {
  return env.PAYPAL_PAYMENT_LINK.trim();
}

/**
 * Builds a customer-facing PayPal URL for the order total.
 * Preference: explicit PAYPAL_PAYMENT_LINK → paypal.me username → PayPal email checkout link.
 */
function isPaypalMeBase(link: string) {
  return /paypal\.me\//i.test(link) || /paypal\.com\/paypalme\//i.test(link);
}

function alreadyHasAmount(link: string) {
  return /\/\d+(?:[.,]\d{1,2})?$/i.test(link);
}

export function buildPaypalPaymentLink(input: {
  amountCents: number;
  itemName?: string;
  receiverEmail?: string;
  meUsername?: string;
  paymentLink?: string;
}) {
  const amount = (Math.max(0, input.amountCents) / 100).toFixed(2);
  const configuredLink = (input.paymentLink !== undefined ? input.paymentLink : paypalConfiguredPaymentLink())
    .trim()
    .replace(/\/$/, "");
  if (configuredLink) {
    if (isPaypalMeBase(configuredLink) && !alreadyHasAmount(configuredLink)) {
      return `${configuredLink}/${amount}`;
    }
    return configuredLink;
  }

  const me = (input.meUsername !== undefined ? input.meUsername : paypalMeUsername()).trim();
  if (me) {
    return `https://www.paypal.com/paypalme/${encodeURIComponent(me)}/${amount}`;
  }

  const receiverEmail = (input.receiverEmail !== undefined ? input.receiverEmail : paypalReceiverEmail()).trim();
  if (!receiverEmail) {
    throw new HttpError(503, "PayPal-Empfängeradresse fehlt.", "PAYMENT_NOT_CONFIGURED");
  }

  const params = new URLSearchParams({
    cmd: "_xclick",
    business: receiverEmail,
    currency_code: "EUR",
    item_name: input.itemName ?? "Pizza Blitz Bestellung",
    no_shipping: "1",
  });
  if (input.amountCents > 0) {
    params.set("amount", amount);
  }
  return `https://www.paypal.com/cgi-bin/webscr?${params.toString()}`;
}

export function paymentMethods() {
  const receiverEmail = paypalReceiverEmail();
  let paymentLink =
    paypalConfiguredPaymentLink() ||
    (paypalMeUsername() ? `https://www.paypal.com/paypalme/${encodeURIComponent(paypalMeUsername())}` : "");
  // Email-only setup still needs a clickable PayPal checkout URL for the customer.
  if (!paymentLink && receiverEmail) {
    paymentLink = buildPaypalPaymentLink({
      amountCents: 0,
      receiverEmail,
      paymentLink: "",
      meUsername: "",
      itemName: "Pizza Blitz Bestellung",
    });
  }
  return describePaymentMethods({
    paypalReceiverEmail: receiverEmail,
    paypalPaymentLink: paymentLink || null,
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
  const paymentLink = buildPaypalPaymentLink({ amountCents, receiverEmail });
  if (!receiverEmail && !paypalConfiguredPaymentLink() && !paypalMeUsername()) {
    throw new HttpError(503, "PayPal-Empfängeradresse fehlt.", "PAYMENT_NOT_CONFIGURED");
  }
  return {
    mode: "manual" as const,
    receiverEmail: receiverEmail || null,
    paymentLink,
    currency: "EUR" as const,
    amountCents,
    note: "Bitte den angezeigten Betrag über den PayPal-Link senden. Die Bestellung gilt erst nach manueller Prüfung durch das Restaurant als bezahlt.",
  };
}
