"use client";

import { formatEuro } from "@/lib/format";
import { useState } from "react";

export type PaypalManualInfo = {
  mode: "manual";
  receiverEmail: string;
  currency: "EUR";
  amountCents: number;
  note?: string;
  status?: string;
  transactionId?: string | null;
};

type Props = {
  info: PaypalManualInfo;
  onSubmitTransactionId?: (transactionId: string) => Promise<void>;
  submitting?: boolean;
  error?: string;
  compact?: boolean;
};

export function PaypalManualPanel({ info, onSubmitTransactionId, submitting = false, error = "", compact = false }: Props) {
  const [transactionId, setTransactionId] = useState(info.transactionId ?? "");
  const [copied, setCopied] = useState(false);
  const paid = info.status === "PAID";
  const failed = info.status === "FAILED";
  const hasReference = Boolean(info.transactionId);

  async function copyEmail() {
    try {
      await navigator.clipboard.writeText(info.receiverEmail);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className={`border border-ink/10 bg-white ${compact ? "p-3" : "p-4"}`}>
      <p className="text-sm font-medium">PayPal · manuelle Zahlung</p>
      <p className="mt-2 text-sm text-mute">
        Bitte den Betrag <span className="font-medium text-ink">{formatEuro(info.amountCents)}</span> ({info.currency}) an die PayPal-Adresse unten senden.
        Die Bestellung wird erst bezahlt, nachdem das Restaurant die Zahlung in PayPal geprüft hat.
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <code className="block flex-1 break-all border border-ink/10 bg-paper px-3 py-2 text-sm">{info.receiverEmail}</code>
        <button type="button" className="min-h-11 border border-ink/15 px-3 text-sm" onClick={() => void copyEmail()}>
          {copied ? "Kopiert" : "E-Mail kopieren"}
        </button>
      </div>
      {info.note ? <p className="mt-2 text-xs text-mute">{info.note}</p> : null}
      {paid ? <p className="mt-3 text-sm text-mute">Zahlung bestätigt.</p> : null}
      {failed ? <p className="mt-3 text-sm text-brand">Zahlung als fehlgeschlagen markiert. Bitte das Restaurant kontaktieren.</p> : null}
      {!paid && !failed && onSubmitTransactionId ? (
        <form
          className="mt-4 grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void onSubmitTransactionId(transactionId.trim());
          }}
        >
          <label className="text-sm">
            PayPal-Transaktions-ID
            <input
              value={transactionId}
              onChange={(event) => setTransactionId(event.target.value)}
              className="mt-1 w-full border border-ink/15 px-3 py-2"
              placeholder="z. B. 1AB23456CD789012E"
              autoComplete="off"
              disabled={submitting}
            />
          </label>
          <p className="text-xs text-mute">Nach der Zahlung in der PayPal-App oder auf paypal.com unter Aktivitäten zu finden.</p>
          {error ? <p className="text-sm text-brand">{error}</p> : null}
          <button type="submit" disabled={submitting || transactionId.trim().length < 8} className="min-h-11 bg-ink px-4 text-sm text-cream disabled:opacity-40">
            {submitting ? "Wird gespeichert…" : hasReference ? "Transaktions-ID aktualisieren" : "Transaktions-ID senden"}
          </button>
        </form>
      ) : null}
      {!paid && !failed && hasReference && !onSubmitTransactionId ? (
        <p className="mt-3 text-sm">Gemeldete Transaktions-ID: <span className="font-medium">{info.transactionId}</span></p>
      ) : null}
    </div>
  );
}
