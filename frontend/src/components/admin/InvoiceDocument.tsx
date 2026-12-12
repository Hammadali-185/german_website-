import { formatEuro, formatGermanDate } from "@/lib/format";
import { publicShopName } from "@/lib/shop-name";
import { orderCode } from "@pizzablitz/shared";

export type InvoiceView = {
  id: string;
  number: string;
  kind: "INVOICE" | "CREDIT_NOTE";
  status: "ISSUED" | "CANCELLED";
  orderId: string;
  orderPublicNumber: number;
  issuedAt: string;
  customerName: string;
  customerEmail: string;
  paymentMethod: string;
  paymentStatus: string;
  totalCents: number;
  taxNote: string;
  businessJson: Record<string, string>;
  customerJson: Record<string, string>;
  totalsJson: {
    subtotalCents: number;
    discountCents: number;
    couponCode?: string | null;
    couponSummary?: string | null;
    productDiscountCents?: number;
    originalSubtotalCents?: number;
    deliveryFeeCents: number;
    totalCents: number;
    amountPaidCents: number;
    balanceCents: number;
  };
  items: Array<{ id: string; position: number; sku?: string; description: string; quantity: number; unitPriceCents: number; lineTotalCents: number }>;
  events: Array<{ id: string; type: string; detail: string | null; createdAt: string }>;
};

const methodLabel: Record<string, string> = { CASH: "Bar", PAYPAL: "PayPal", CARD: "Karte", SOFORT: "Sofort" };
const paymentLabel: Record<string, string> = {
  PAID: "Bezahlt",
  UNPAID: "Unbezahlt",
  PENDING: "Ausstehend",
  FAILED: "Fehlgeschlagen",
  NOT_CONFIGURED: "Nicht konfiguriert",
};

export function InvoiceDocument({ invoice }: { invoice: InvoiceView }) {
  const business = invoice.businessJson ?? {};
  const customer = invoice.customerJson ?? {};
  const totals = invoice.totalsJson;
  const title = invoice.kind === "CREDIT_NOTE" ? "Gutschrift" : "Rechnung";
  return (
    <article className="invoice-sheet bg-white text-forest">
      <header className="flex items-start justify-between gap-6 border-b border-forest/10 pb-4">
        <div>
          {business.logoUrl ? <img src={business.logoUrl} alt="" className="mb-3 h-12 w-auto object-contain" /> : null}
          <p className="text-lg font-semibold">{publicShopName(business.tradeName) || publicShopName(business.legalName) || "Restaurant"}</p>
          {business.legalName && publicShopName(business.legalName) !== publicShopName(business.tradeName) ? <p className="text-sm">{publicShopName(business.legalName)}</p> : null}
          <p className="text-sm">{business.street}</p>
          <p className="text-sm">{[business.postalCode, business.city].filter(Boolean).join(" ")}</p>
          <p className="text-sm">{[business.phone, business.email].filter(Boolean).join(" · ")}</p>
          {business.vatId ? <p className="text-sm">USt-IdNr. {business.vatId}</p> : null}
          {business.taxNumber ? <p className="text-sm">Steuernummer {business.taxNumber}</p> : null}
        </div>
        <div className="text-right text-sm">
          <h2 className="text-xl font-semibold">{title}</h2>
          {invoice.status === "CANCELLED" ? <p className="font-medium text-brand">Storniert</p> : null}
          <p>Nr. {invoice.number}</p>
          <p>Datum {formatGermanDate(invoice.issuedAt)}</p>
          <p>Bestellung {orderCode(invoice.orderPublicNumber)}</p>
        </div>
      </header>
      <section className="grid gap-4 py-4 text-sm sm:grid-cols-2">
        <div>
          <p className="font-medium">Kunde</p>
          <p>{invoice.customerName || "Kein Name"}</p>
          {customer.street ? <p>{customer.street}</p> : null}
          <p>{[customer.postalCode, customer.city].filter(Boolean).join(" ")}</p>
          {invoice.customerEmail ? <p>{invoice.customerEmail}</p> : null}
          {customer.phone ? <p>{customer.phone}</p> : null}
        </div>
        <div>
          <p>Erfüllung: {customer.fulfillment === "DELIVERY" ? "Lieferung" : "Abholung"}</p>
          <p>Zahlungsart: {methodLabel[invoice.paymentMethod] ?? invoice.paymentMethod}</p>
          <p>Zahlungsstatus: {paymentLabel[invoice.paymentStatus] ?? invoice.paymentStatus}</p>
        </div>
      </section>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-y border-forest/15 text-left">
            <th className="py-2 pr-2">Pos.</th>
            <th className="py-2 pr-2">Artikel</th>
            <th className="py-2 pr-2 text-right">Menge</th>
            <th className="py-2 pr-2 text-right">Einzelpreis</th>
            <th className="py-2 text-right">Gesamt</th>
          </tr>
        </thead>
        <tbody>
          {invoice.items.map((item) => (
            <tr key={item.id} className="border-b border-forest/10 align-top">
              <td className="py-2 pr-2">{item.position}</td>
              <td className="whitespace-pre-line py-2 pr-2">{item.description}</td>
              <td className="py-2 pr-2 text-right">{item.quantity}</td>
              <td className="py-2 pr-2 text-right">{formatEuro(item.unitPriceCents)}</td>
              <td className="py-2 text-right">{formatEuro(item.lineTotalCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="ml-auto mt-4 w-full max-w-xs text-sm">
        {totals.productDiscountCents ? <div className="flex justify-between py-1"><dt>Ursprünglich</dt><dd>{formatEuro(totals.originalSubtotalCents ?? totals.subtotalCents)}</dd></div> : null}
        {totals.productDiscountCents ? <div className="flex justify-between py-1"><dt>Produktrabatt</dt><dd>−{formatEuro(totals.productDiscountCents)}</dd></div> : null}
        <div className="flex justify-between py-1"><dt>Zwischensumme</dt><dd>{formatEuro(totals.subtotalCents)}</dd></div>
        <div className="flex justify-between py-1"><dt>Rabatt{totals.couponCode ? ` (${totals.couponCode})` : ""}</dt><dd>{formatEuro(totals.discountCents)}</dd></div>
        <div className="flex justify-between py-1"><dt>Lieferkosten</dt><dd>{formatEuro(totals.deliveryFeeCents)}</dd></div>
        <div className="flex justify-between border-t border-forest/15 py-2 font-semibold"><dt>Gesamt</dt><dd>{formatEuro(totals.totalCents)}</dd></div>
        <div className="flex justify-between py-1"><dt>Bezahlt</dt><dd>{formatEuro(totals.amountPaidCents)}</dd></div>
        <div className="flex justify-between py-1"><dt>Offen</dt><dd>{formatEuro(totals.balanceCents)}</dd></div>
      </dl>
      <p className="mt-4 text-xs leading-5 text-mute">{invoice.taxNote}</p>
      {business.paymentTerms ? <p className="mt-2 text-xs leading-5">{business.paymentTerms}</p> : null}
      {business.footerText ? <p className="mt-2 text-xs leading-5">{business.footerText}</p> : null}
    </article>
  );
}
