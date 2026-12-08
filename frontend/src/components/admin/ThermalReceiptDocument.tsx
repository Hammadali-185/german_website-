import { formatEuro, formatGermanDate } from "@/lib/format";
import { orderCode } from "@pizzablitz/shared";
import type { InvoiceView } from "./InvoiceDocument";

const methodLabel: Record<string, string> = { CASH: "Bar", PAYPAL: "PayPal", CARD: "Karte", SOFORT: "Sofort" };
const paymentLabel: Record<string, string> = {
  PAID: "Bezahlt",
  UNPAID: "Unbezahlt",
  PENDING: "Ausstehend",
  FAILED: "Fehlgeschlagen",
  NOT_CONFIGURED: "Nicht konfiguriert",
};

function issuedAtTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/** Compact 80mm/58mm POS receipt. Separate from the A4 InvoiceDocument. */
export function ThermalReceiptDocument({
  invoice,
  widthMm = 80,
}: {
  invoice: InvoiceView;
  widthMm?: 80 | 58;
}) {
  const business = invoice.businessJson ?? {};
  const customer = invoice.customerJson ?? {};
  const totals = invoice.totalsJson;
  const notes = customer.notes?.trim() || "";
  const fulfillment = customer.fulfillment === "DELIVERY" ? "Lieferung" : "Abholung";

  return (
    <article className="thermal-receipt text-black" data-width={widthMm}>
      <header className="text-center">
        <p className="shop-name">{business.tradeName || business.legalName || "Pizza Blitz"}</p>
        {business.street ? <p>{business.street}</p> : null}
        <p>{[business.postalCode, business.city].filter(Boolean).join(" ")}</p>
        {business.phone ? <p>Tel. {business.phone}</p> : null}
      </header>

      <hr className="rule" />

      <section>
        <p>
          <strong>Bestellung {orderCode(invoice.orderPublicNumber)}</strong>
        </p>
        <p>
          {formatGermanDate(invoice.issuedAt)} {issuedAtTime(invoice.issuedAt)}
        </p>
        <p>Rechnung {invoice.number}</p>
        <p>{fulfillment}</p>
      </section>

      <hr className="rule" />

      <section>
        <p>
          <strong>{invoice.customerName || "Gast"}</strong>
        </p>
        {customer.phone ? <p>Tel. {customer.phone}</p> : null}
        {customer.fulfillment === "DELIVERY" ? (
          <>
            {customer.street ? <p>{customer.street}</p> : null}
            <p>{[customer.postalCode, customer.city].filter(Boolean).join(" ")}</p>
          </>
        ) : null}
      </section>

      <hr className="rule" />

      <section className="items">
        {invoice.items.map((item) => (
          <div key={item.id} className="item">
            <div className="item-row">
              <span className="qty">{item.quantity}×</span>
              <span className="name">{item.description.split("\n")[0]}</span>
              <span className="price">{formatEuro(item.lineTotalCents)}</span>
            </div>
            {item.description.includes("\n") ? (
              <p className="extras">{item.description.split("\n").slice(1).join(" · ")}</p>
            ) : null}
          </div>
        ))}
      </section>

      <hr className="rule" />

      <section className="totals">
        {totals.productDiscountCents ? (
          <div className="total-row">
            <span>Produktrabatt</span>
            <span>−{formatEuro(totals.productDiscountCents)}</span>
          </div>
        ) : null}
        <div className="total-row">
          <span>Zwischensumme</span>
          <span>{formatEuro(totals.subtotalCents)}</span>
        </div>
        {totals.discountCents ? (
          <div className="total-row">
            <span>Rabatt{totals.couponCode ? ` (${totals.couponCode})` : ""}</span>
            <span>−{formatEuro(totals.discountCents)}</span>
          </div>
        ) : null}
        {totals.deliveryFeeCents ? (
          <div className="total-row">
            <span>Lieferung</span>
            <span>{formatEuro(totals.deliveryFeeCents)}</span>
          </div>
        ) : null}
        <div className="total-row grand">
          <span>Gesamt</span>
          <span>{formatEuro(totals.totalCents)}</span>
        </div>
      </section>

      <hr className="rule" />

      <section>
        <p>Zahlung: {methodLabel[invoice.paymentMethod] ?? invoice.paymentMethod}</p>
        <p>Status: {paymentLabel[invoice.paymentStatus] ?? invoice.paymentStatus}</p>
      </section>

      {notes ? (
        <>
          <hr className="rule" />
          <section>
            <p>
              <strong>Hinweis</strong>
            </p>
            <p className="notes">{notes}</p>
          </section>
        </>
      ) : null}

      <hr className="rule" />

      <footer className="text-center">
        <p>Vielen Dank für Ihre Bestellung!</p>
        <p>Pizza Blitz · Östringen</p>
      </footer>
    </article>
  );
}
