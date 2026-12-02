export type PaymentMethodDescriptor = {
  method: "CASH" | "PAYPAL" | "CARD" | "SOFORT";
  label: string;
  available: boolean;
  reason: string | null;
  mode?: "manual" | null;
  receiverEmail?: string | null;
  currency?: "EUR" | null;
};

function onlineApiMethod(
  method: "CARD" | "SOFORT",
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
  card: boolean;
  sofort: boolean;
}): PaymentMethodDescriptor[] {
  const receiver = flags.paypalReceiverEmail.trim();
  const paypalManual = Boolean(receiver);
  return [
    { method: "CASH", label: "Barzahlung bei Übergabe", available: true, reason: null },
    {
      method: "PAYPAL",
      label: "PayPal",
      available: paypalManual,
      reason: paypalManual
        ? null
        : "PayPal-Empfängeradresse fehlt. Manuelle PayPal-Zahlung ist nicht konfiguriert.",
      mode: paypalManual ? "manual" : null,
      receiverEmail: paypalManual ? receiver : null,
      currency: paypalManual ? "EUR" : null,
    },
    onlineApiMethod("CARD", "Kreditkarte", flags.card, "Kartenzahlung ist nicht konfiguriert. Eine Zahlung wird nicht simuliert."),
    onlineApiMethod("SOFORT", "Sofortüberweisung", flags.sofort, "Sofortüberweisung ist nicht konfiguriert. Eine Zahlung wird nicht simuliert."),
  ];
}
