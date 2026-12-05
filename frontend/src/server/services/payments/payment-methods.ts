export type PaymentMethodDescriptor = {
  method: "CASH" | "PAYPAL" | "CARD" | "SOFORT";
  label: string;
  available: boolean;
  reason: string | null;
  mode?: "manual" | null;
  receiverEmail?: string | null;
  paymentLink?: string | null;
  currency?: "EUR" | null;
};

function onlineApiMethod(
  method: "SOFORT",
  label: string,
  configured: boolean,
  missingReason: string,
): PaymentMethodDescriptor {
  return {
    method,
    label,
    available: false,
    reason: configured
      ? "Zugangsdaten ersetzen keine bestandene Zahlungsprüfung. Eine Zahlung wird nicht ausgeführt."
      : missingReason,
  };
}

export function describePaymentMethods(flags: {
  paypalReceiverEmail: string;
  paypalPaymentLink?: string | null;
  card: boolean;
  sofort: boolean;
}): PaymentMethodDescriptor[] {
  const receiverEmail = flags.paypalReceiverEmail.trim();
  const paymentLink = flags.paypalPaymentLink?.trim() || null;
  const paypalReady = Boolean(receiverEmail || paymentLink);

  return [
    { method: "CASH", label: "Barzahlung bei Übergabe", available: true, reason: null },
    {
      method: "PAYPAL",
      label: "PayPal",
      available: paypalReady,
      reason: paypalReady
        ? null
        : "PayPal ist nicht konfiguriert. Bitte wählen Sie Barzahlung.",
      mode: paypalReady ? "manual" : null,
      receiverEmail: receiverEmail || null,
      paymentLink,
      currency: paypalReady ? "EUR" : null,
    },
    onlineApiMethod("SOFORT", "Sofortüberweisung", flags.sofort, "Sofortüberweisung ist nicht konfiguriert. Eine Zahlung wird nicht simuliert."),
  ];
}
