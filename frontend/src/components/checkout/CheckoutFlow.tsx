"use client";

import { CartCatalogSync } from "@/components/cart/CartCatalogSync";
import { OrderProgressCard } from "@/components/checkout/OrderProgressCard";
import { AddressLookup, type AddressSuggestion } from "@/components/delivery/AddressLookup";
import { PaypalManualPanel, type PaypalManualInfo } from "@/components/payments/PaypalManualPanel";
import { api } from "@/lib/api";
import { cartPersistHasHydrated, onCartPersistHydration } from "@/lib/cart-persist";
import { startPolling } from "@/lib/order-sync-client";
import { formatEuro } from "@/lib/format";
import { priceCartLine, useCart } from "@/store/cart";
import type { Restaurant } from "@/types/catalog";
import { OUTSIDE_DELIVERY_RADIUS_MESSAGE, pickDeliveryArea, withinDeliveryRadius } from "@pizzablitz/shared";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

type Method = {
  method: "CASH" | "PAYPAL" | "CARD" | "SOFORT";
  label: string;
  available: boolean;
  reason: string | null;
  mode?: "manual" | null;
  receiverEmail?: string | null;
  paymentLink?: string | null;
  currency?: "EUR" | null;
};
type Area = { id: string; postalCode: string; locality: string; minimumOrderCents: number; deliveryFeeCents: number | null };
type Quote = {
  subtotalCents: number;
  originalSubtotalCents?: number;
  productDiscountCents?: number;
  discountCents?: number;
  couponCode?: string | null;
  couponSummary?: string | null;
  deliveryFeeCents: number;
  totalCents: number;
  minimumOrderCents: number;
  distanceKm?: number | null;
};
type PlacedOrder = {
  id: string;
  publicNumber: number;
  status: string;
  trackingToken?: string;
  totalCents?: number;
  payment?: { method: string; status: string } | null;
  paypalPayment?: PaypalManualInfo & {
    status: string;
    transactionId?: string | null;
  };
};

const steps = ["Lieferung", "Kontakt", "Adresse", "Hinweise", "Zahlung", "Prüfen"];

function openPaypalCheckoutLink(baseLink: string, amountCents: number) {
  const amount = (Math.max(0, amountCents) / 100).toFixed(2);
  const trimmed = baseLink.trim().replace(/\/$/, "");
  const isMe = /paypal\.me\//i.test(trimmed) || /paypal\.com\/paypalme\//i.test(trimmed);
  let link = trimmed;
  if (amountCents > 0 && isMe && !/\/\d+(?:[.,]\d{1,2})?$/i.test(trimmed)) {
    link = `${trimmed}/${amount}`;
  } else if (amountCents > 0 && /cgi-bin\/webscr/i.test(trimmed)) {
    const url = new URL(trimmed);
    url.searchParams.set("amount", amount);
    link = url.toString();
  }
  window.open(link, "_blank", "noopener,noreferrer");
}

export function CheckoutFlow({ restaurant, initialMethods = [] }: { restaurant: Restaurant; initialMethods?: Method[] }) {
  const lines = useCart((state) => state.lines);
  const clear = useCart((state) => state.clear);
  const [hydrated, setHydrated] = useState(false);
  const [step, setStep] = useState(0);
  const [fulfillment, setFulfillment] = useState<"DELIVERY" | "PICKUP">("DELIVERY");
  const [customer, setCustomer] = useState({ firstName: "", lastName: "", email: "", phone: "" });
  const [address, setAddress] = useState({ street: "", postalCode: "", city: "" });
  const [place, setPlace] = useState<AddressSuggestion | null>(null);
  const [areaId, setAreaId] = useState("");
  const [areas, setAreas] = useState<Area[]>([]);
  const [notes, setNotes] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<Method["method"]>("CASH");
  const [couponCode, setCouponCode] = useState("");
  const [methods, setMethods] = useState<Method[]>(initialMethods);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState("");
  const [orderPlaced, setOrderPlaced] = useState(false);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [orderStatus, setOrderStatus] = useState("PENDING");
  const [paymentStatus, setPaymentStatus] = useState<string | null>(null);
  const [paypalInfo, setPaypalInfo] = useState<(PaypalManualInfo & { status: string; transactionId?: string | null }) | null>(null);
  const [paypalReferenceError, setPaypalReferenceError] = useState("");
  const [paypalReferenceSubmitting, setPaypalReferenceSubmitting] = useState(false);
  const [trackingToken, setTrackingToken] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const idempotencyKey = useRef(crypto.randomUUID());
  const quotingLock = useRef(false);
  const submittingLock = useRef(false);
  const [quoting, setQuoting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const busy = quoting || submitting;
  const selectedPaypal = methods.find((method) => method.method === "PAYPAL" && method.available);
  const subtotal = useMemo(() => lines.reduce((sum, line) => sum + priceCartLine(line).lineTotalCents, 0), [lines]);
  const postalMatches = areas.filter((area) => area.postalCode === address.postalCode);
  const areaChoices = postalMatches;

  useEffect(() => {
    setHydrated(cartPersistHasHydrated());
    return onCartPersistHydration(() => setHydrated(true));
  }, []);

  useEffect(() => {
    if (!trackingToken || !orderId) return;
    let since: string | null = null;
    let sinceId: string | null = null;
    const terminal = new Set(["COMPLETED", "REJECTED", "CANCELLED", "DELIVERED"]);
    setLive(true);
    const stop = startPolling({
      intervalMs: 5000,
      hiddenIntervalMs: 20000,
      onTick: async (signal) => {
        const params = new URLSearchParams();
        if (since) params.set("since", since);
        if (sinceId) params.set("sinceId", sinceId);
        const data = await api<{
          item: PlacedOrder | null;
          changed: boolean;
          nextSince: string;
          nextSinceId: string;
        }>(`/api/orders/track/${trackingToken}/sync?${params}`, { signal });
        since = data.nextSince;
        sinceId = data.nextSinceId;
        if (data.changed && data.item) {
          setOrderStatus(data.item.status);
          setPaymentStatus(data.item.payment?.status ?? null);
          if (data.item.paypalPayment) setPaypalInfo(data.item.paypalPayment);
          if (terminal.has(data.item.status)) setLive(false);
        }
      },
    });
    return () => {
      stop();
      setLive(false);
    };
  }, [trackingToken, orderId]);

  useEffect(() => {
    api<Area[]>("/api/delivery/areas")
      .then(setAreas)
      .catch(() => setAreas([]));
    // Methods arrive with the page; the request only refreshes them and keeps them if it fails.
    api<Method[]>("/api/payments/methods")
      .then(setMethods)
      .catch(() => undefined);
  }, []);

  const quoteBody = JSON.stringify({
    fulfillment,
    postalCode: address.postalCode,
    deliveryAreaId: fulfillment === "DELIVERY" ? areaId : undefined,
    latitude: place?.latitude,
    longitude: place?.longitude,
    couponCode: couponCode.trim() || undefined,
    items: lines.map((line) => ({
      productId: line.productId,
      variantId: line.variantId,
      quantity: line.quantity,
      choiceOptionIds: line.choices.map((choice) => choice.id),
      extraIds: line.extras.map((extra) => extra.id),
    })),
  });
  const quoteRequest = useRef<{ body: string; promise: Promise<Quote> } | null>(null);

  function requestQuote(body: string) {
    if (quoteRequest.current?.body === body) return quoteRequest.current.promise;
    const promise = api<Quote>("/api/orders/quote", { method: "POST", body });
    const entry = { body, promise };
    quoteRequest.current = entry;
    // A failed request must not be reused; the next click asks the server again.
    promise.catch(() => {
      if (quoteRequest.current === entry) quoteRequest.current = null;
    });
    return promise;
  }

  // The total is calculated in the background while the customer picks a payment method,
  // so "Summe prüfen" usually shows it immediately.
  useEffect(() => {
    if (step === 4 && lines.length) void requestQuote(quoteBody).catch(() => undefined);
  }, [step, quoteBody, lines.length]);

  async function review() {
    if (quotingLock.current || submittingLock.current) return;
    quotingLock.current = true;
    setQuoting(true);
    setError("");
    try {
      const next = await requestQuote(quoteBody);
      setQuote(next);
      setStep(5);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Die Bestellung kann nicht berechnet werden.");
    } finally {
      quotingLock.current = false;
      setQuoting(false);
    }
  }

  async function confirm() {
    if (quotingLock.current || submittingLock.current) return;
    submittingLock.current = true;
    setSubmitting(true);
    setError("");
    try {
      const order = await api<PlacedOrder>("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          fulfillment,
          idempotencyKey: idempotencyKey.current,
          postalCode: address.postalCode,
          deliveryAreaId: fulfillment === "DELIVERY" ? areaId : undefined,
          customer,
          address: fulfillment === "DELIVERY" ? { ...address, latitude: place?.latitude, longitude: place?.longitude } : { street: "", postalCode: "", city: "" },
          notes,
          couponCode: couponCode.trim() || undefined,
          paymentMethod,
          items: lines.map((line) => ({
            productId: line.productId,
            variantId: line.variantId,
            quantity: line.quantity,
            choiceOptionIds: line.choices.map((choice) => choice.id),
            extraIds: line.extras.map((extra) => extra.id),
          })),
        }),
      });
      setOrderPlaced(true);
      setOrderId(order.id);
      setOrderStatus(order.status);
      setPaymentStatus(order.payment?.status ?? null);
      setPaypalInfo(order.paypalPayment ?? null);
      setTrackingToken(order.trackingToken ?? null);
      clear();
    } catch (caught) {
      // Cart is intentionally left intact until a successful create.
      setError(
        caught instanceof Error
          ? `${caught.message} Deine Auswahl bleibt gespeichert — bitte erneut versuchen.`
          : "Die Bestellung wurde nicht gespeichert. Deine Auswahl bleibt gespeichert — bitte erneut versuchen.",
      );
    } finally {
      submittingLock.current = false;
      setSubmitting(false);
    }
  }

  if (orderPlaced) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <OrderProgressCard status={orderStatus} fulfillment={fulfillment} />
        <p className="mt-4 text-mute">
          Der Status wird hier aktualisiert. Es wird keine E-Mail und keine SMS verschickt.
          {paymentMethod === "CASH" ? " Bei Barzahlung wird der Betrag bei Übergabe kassiert." : ""}
          {paymentMethod === "PAYPAL" ? " Bei PayPal bitte zuerst überweisen und danach die Transaktions-ID hier eintragen." : ""}
        </p>
        {paymentStatus ? <p className="mt-1 text-sm text-mute">Zahlung: {paymentStatus === "PAID" ? "Bezahlt" : paymentStatus === "PENDING" ? "Offen / Prüfung ausstehend" : paymentStatus === "FAILED" ? "Fehlgeschlagen" : paymentStatus}</p> : null}
        <p className="mt-1 text-xs text-mute">{live ? "Live verbunden" : "Live getrennt, der Status wird weiterhin abgefragt."}</p>
        {paypalInfo && trackingToken ? (
          <div className="mt-6">
            <PaypalManualPanel
              info={paypalInfo}
              submitting={paypalReferenceSubmitting}
              error={paypalReferenceError}
              onSubmitTransactionId={
                paypalInfo.status === "PAID" || paypalInfo.status === "FAILED"
                  ? undefined
                  : async (transactionId) => {
                      setPaypalReferenceError("");
                      setPaypalReferenceSubmitting(true);
                      try {
                        const updated = await api<PlacedOrder>(`/api/orders/track/${trackingToken}/paypal-reference`, {
                          method: "POST",
                          body: JSON.stringify({ transactionId }),
                        });
                        setPaymentStatus(updated.payment?.status ?? "PENDING");
                        if (updated.paypalPayment) setPaypalInfo(updated.paypalPayment);
                      } catch (caught) {
                        setPaypalReferenceError(caught instanceof Error ? caught.message : "Die Transaktions-ID wurde nicht gespeichert.");
                      } finally {
                        setPaypalReferenceSubmitting(false);
                      }
                    }
              }
            />
          </div>
        ) : null}
        <Link href="/menu" className="mt-8 inline-block bg-brand px-5 py-3 text-sm font-semibold text-white">
          Zurück zur Karte
        </Link>
      </div>
    );
  }

  if (!hydrated) {
    return <p className="px-4 py-16 text-center text-mute">Warenkorb wird geladen.</p>;
  }

  if (!lines.length) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <h1 className="font-display text-5xl">Warenkorb ist leer</h1>
        <Link href="/menu" className="mt-6 inline-block text-brand">
          Speisekarte öffnen
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto grid max-w-5xl gap-8 px-4 py-10 lg:grid-cols-[1fr_280px]">
      <CartCatalogSync />
      <div>
        <p className="text-xs uppercase tracking-[0.2em] text-mute">
          Schritt {step + 1} von {steps.length}: {steps[step]}
        </p>
        <h1 className="mt-2 font-display text-4xl sm:text-5xl">Kasse</h1>
        {!restaurant.open ? <p className="mt-4 bg-white p-4 text-sm">Das Restaurant hat nach den veröffentlichten Zeiten derzeit geschlossen. Die Bestellung wird vom Server abgelehnt.</p> : null}
        {lines.some((line) => !line.orderingEnabled || line.productId.startsWith("file-") || line.variantId.startsWith("file-")) ? (
          <p className="mt-4 bg-white p-4 text-sm">Diese Artikel stammen aus der lokalen Datei und haben noch keine Datenbank-IDs. Starte die API, damit die Bestellung gespeichert werden kann.</p>
        ) : null}

        {step === 0 ? (
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {(["DELIVERY", "PICKUP"] as const).map((value) => (
              <button key={value} type="button" onClick={() => setFulfillment(value)} className={`border p-5 text-left ${fulfillment === value ? "border-brand bg-white" : "border-ink/10"}`}>
                <span className="font-display text-3xl">{value === "DELIVERY" ? "Lieferung" : "Abholung"}</span>
                <span className="mt-2 block text-sm text-mute">{value === "DELIVERY" ? "In ein veröffentlichtes Liefergebiet." : `${restaurant.street}, ${restaurant.postalCode} ${restaurant.city}`}</span>
              </button>
            ))}
          </div>
        ) : null}

        {step === 1 ? (
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {(["firstName", "lastName", "email", "phone"] as const).map((field) => (
              <label key={field} className="text-sm">
                {field === "firstName" ? "Vorname" : field === "lastName" ? "Nachname" : field === "email" ? "E-Mail (optional)" : "Telefon"}
                <input className="mt-1 w-full border border-ink/15 px-3 py-3" value={customer[field]} onChange={(event) => setCustomer({ ...customer, [field]: event.target.value })} />
              </label>
            ))}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="mt-6 grid gap-3">
            {fulfillment === "DELIVERY" ? (
              <>
                <AddressLookup
                  shop={restaurant}
                  selected={place}
                  onClear={() => {
                    setPlace(null);
                    setAddress({ street: "", postalCode: "", city: "" });
                    setAreaId("");
                  }}
                  onSelect={(suggestion) => {
                    setPlace(suggestion);
                    setAddress({ street: suggestion.street, postalCode: suggestion.postalCode, city: suggestion.city });
                    const chosen = pickDeliveryArea(areas, {
                      postalCode: suggestion.postalCode,
                      city: suggestion.city,
                      district: suggestion.district,
                      locality: suggestion.locality,
                    });
                    setAreaId(chosen?.id ?? "");
                  }}
                />
                {place && !withinDeliveryRadius(restaurant, place) ? (
                  <p className="text-sm text-brand">{OUTSIDE_DELIVERY_RADIUS_MESSAGE}</p>
                ) : null}
                {place && withinDeliveryRadius(restaurant, place) ? (
                <div className="grid gap-2">
                  {areaChoices.map((area) => (
                    <button key={area.id} type="button" onClick={() => setAreaId(area.id)} className={`border px-3 py-3 text-left text-sm ${areaId === area.id ? "border-brand" : "border-ink/10"}`}>
                      {area.locality} · Mindestbestellwert {formatEuro(area.minimumOrderCents)}
                      {area.deliveryFeeCents == null ? " · keine veröffentlichte Liefergebühr" : ` · ${formatEuro(area.deliveryFeeCents)} Liefergebühr`}
                    </button>
                  ))}
                  {!place.postalCode || place.postalCode.length !== 5 ? (
                    <p className="text-sm text-brand">Diese Adresse konnte nicht vollständig geortet werden. Bitte einen Vorschlag mit Postleitzahl wählen.</p>
                  ) : null}
                  {place.postalCode.length === 5 && postalMatches.length === 0 ? <p className="text-sm text-brand">Diese Adresse liegt außerhalb der veröffentlichten Liefergebiete.</p> : null}
                  {areaChoices.length > 1 && !areaId ? <p className="text-sm text-mute">Bitte den passenden Ort auswählen.</p> : null}
                </div>
                ) : null}
              </>
            ) : (
              <p className="bg-white p-4 text-sm">Abholung bei {restaurant.tradeName}, {restaurant.street}, {restaurant.postalCode} {restaurant.city}.</p>
            )}
          </div>
        ) : null}

        {step === 3 ? (
          <textarea className="mt-6 min-h-32 w-full border border-ink/15 p-3" placeholder="Lieferhinweis, optional" value={notes} onChange={(event) => setNotes(event.target.value)} />
        ) : null}

        {step === 4 ? (
          <div className="mt-6 grid gap-3">
            {methods.filter((method) => method.available).map((method) => (
              <label key={method.method} className={`border p-4 ${!method.available ? "opacity-60" : ""}`}>
                <input
                  type="radio"
                  name="payment"
                  disabled={!method.available}
                  checked={paymentMethod === method.method}
                  onChange={() => {
                    setPaymentMethod(method.method);
                    if (method.method === "PAYPAL" && method.paymentLink) {
                      openPaypalCheckoutLink(method.paymentLink, quote?.totalCents ?? subtotal);
                    }
                  }}
                />
                <span className="ml-2">{method.label}</span>
                {!method.available && method.reason ? <span className="mt-1 block text-sm text-mute">{method.reason}</span> : null}
              </label>
            ))}
            {paymentMethod === "PAYPAL" && (selectedPaypal?.paymentLink || selectedPaypal?.receiverEmail) ? (
              <div className="border border-ink/10 bg-white p-4 text-sm">
                <p>PayPal ist ausgewählt. Beim Klick öffnet sich der PayPal-Link. Nach der Bestellung kannst du erneut zu PayPal und danach die Transaktions-ID eintragen.</p>
                {selectedPaypal.receiverEmail ? <p className="mt-2">Empfänger: <code className="break-all">{selectedPaypal.receiverEmail}</code></p> : null}
                {selectedPaypal.paymentLink ? (
                  <button
                    type="button"
                    className="mt-3 min-h-11 w-full bg-[#0070ba] px-4 text-sm font-semibold text-white hover:bg-[#005ea6]"
                    onClick={() => openPaypalCheckoutLink(selectedPaypal.paymentLink!, quote?.totalCents ?? subtotal)}
                  >
                    PayPal-Link öffnen
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 5 && quote ? (
          <div className="mt-6 bg-white p-5">
            {quote.productDiscountCents ? (
              <>
                <p className="flex justify-between text-sm"><span>Ursprüngliche Summe</span><span>{formatEuro(quote.originalSubtotalCents ?? quote.subtotalCents)}</span></p>
                <p className="mt-2 flex justify-between text-sm"><span>Produktrabatt</span><span>−{formatEuro(quote.productDiscountCents)}</span></p>
              </>
            ) : null}
            <p className="mt-2 flex justify-between text-sm"><span>Zwischensumme</span><span>{formatEuro(quote.subtotalCents)}</span></p>
            <label className="mt-3 block text-sm">Gutscheincode
              <input value={couponCode} onChange={(event) => setCouponCode(event.target.value)} className="mt-1 w-full border border-ink/15 px-3 py-2" placeholder="Optional" />
            </label>
            <button type="button" className="mt-2 text-sm underline" onClick={() => void review()}>Code prüfen</button>
            {quote.discountCents ? <p className="mt-2 flex justify-between text-sm"><span>Gutschein {quote.couponCode}</span><span>−{formatEuro(quote.discountCents)}</span></p> : null}
            <p className="mt-2 flex justify-between text-sm"><span>Liefergebühr</span><span>{formatEuro(quote.deliveryFeeCents)}</span></p>
            <p className="mt-4 flex flex-wrap items-end justify-between gap-2 font-display text-3xl"><span>Gesamt</span><span>{formatEuro(quote.totalCents)}</span></p>
            <p className="mt-3 text-xs text-mute">Der Betrag wurde vom Server aus der aktuellen Karte berechnet.</p>
            {quote.distanceKm != null ? <p className="mt-2 text-sm text-mute">Entfernung zum Shop: {quote.distanceKm.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km</p> : null}
            {paymentMethod === "PAYPAL" ? (
              <div className="mt-3 space-y-2 text-sm">
                <p className="text-mute">
                  Zahlung per PayPal{selectedPaypal?.receiverEmail ? ` an ${selectedPaypal.receiverEmail}` : ""}. Bitte genau {formatEuro(quote.totalCents)} senden.
                </p>
                {selectedPaypal?.paymentLink ? (
                  <button
                    type="button"
                    className="min-h-11 w-full bg-[#0070ba] px-4 text-sm font-semibold text-white hover:bg-[#005ea6]"
                    onClick={() => openPaypalCheckoutLink(selectedPaypal.paymentLink!, quote.totalCents)}
                  >
                    PayPal-Link öffnen · {formatEuro(quote.totalCents)}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {busy ? (
          <p className="mt-4 text-sm text-mute" role="status" aria-live="polite">
            {quoting ? "Summe wird berechnet…" : "Bestellung wird gespeichert…"} Das kann bei der ersten Anfrage etwas dauern — bitte warten, die Seite ist nicht abgestürzt.
          </p>
        ) : null}
        {error ? <p className="mt-4 text-sm text-brand">{error}</p> : null}
        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row">
          {step > 0 ? <button type="button" className="min-h-12 border border-ink/15 px-4 sm:w-auto" onClick={() => setStep((value) => value - 1)}>Zurück</button> : null}
          {step < 4 ? (
            <button
              type="button"
              className="min-h-12 bg-ink px-4 text-cream sm:w-auto"
              onClick={() => {
                if (step === 1) {
                  const email = customer.email.trim();
                  const phone = customer.phone.trim();
                  const digits = phone.replace(/\D/g, "");
                  if (!customer.firstName.trim() || !customer.lastName.trim()) {
                    setError("Bitte Vorname und Nachname ausfüllen.");
                    return;
                  }
                  if (digits.length < 6 || digits.length > 15 || !/^\+?[0-9][0-9\s()/-]*$/.test(phone)) {
                    setError("Bitte eine gültige Telefonnummer angeben.");
                    return;
                  }
                  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                    setError("Die E-Mail-Adresse ist ungültig.");
                    return;
                  }
                }
                if (step === 2 && fulfillment === "DELIVERY") {
                  if (!place) {
                    setError("Diese Adresse konnte nicht gefunden werden. Bitte einen Vorschlag auswählen.");
                    return;
                  }
                  if (!Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) {
                    setError("Diese Adresse konnte nicht gefunden werden. Bitte einen Vorschlag auswählen.");
                    return;
                  }
                  if (!withinDeliveryRadius(restaurant, place)) {
                    setError(OUTSIDE_DELIVERY_RADIUS_MESSAGE);
                    return;
                  }
                  if (!place.postalCode || place.postalCode.length !== 5 || !areaId) {
                    setError(
                      place.postalCode && place.postalCode.length === 5 && postalMatches.length === 0
                        ? "Diese Adresse liegt außerhalb der veröffentlichten Liefergebiete."
                        : areaChoices.length > 1 && !areaId
                          ? "Bitte den passenden Ort auswählen."
                          : "Diese Adresse konnte nicht vollständig geortet werden. Bitte einen Vorschlag mit Postleitzahl und Ort wählen.",
                    );
                    return;
                  }
                }
                setError("");
                setStep((value) => value + 1);
              }}
            >
              Weiter
            </button>
          ) : null}
          {step === 4 ? (
            <button
              type="button"
              disabled={busy}
              className="min-h-12 bg-ink px-4 text-cream disabled:opacity-40"
              onClick={() => void review()}
            >
              {quoting ? "Wird berechnet…" : "Summe prüfen"}
            </button>
          ) : null}
          {step === 5 ? (
            <button
              type="button"
              disabled={
                busy ||
                !restaurant.open ||
                lines.some((line) => !line.orderingEnabled || line.productId.startsWith("file-") || line.variantId.startsWith("file-"))
              }
              className="min-h-12 bg-brand px-4 text-white disabled:opacity-40"
              onClick={() => void confirm()}
            >
              {submitting ? "Wird gespeichert…" : "Verbindlich bestellen"}
            </button>
          ) : null}
        </div>
      </div>
      <aside className="bg-white p-4 text-sm">
        <p className="font-medium">Deine Auswahl</p>
        <p className="mt-2 text-mute">Anzeige im Browser: {formatEuro(subtotal)}</p>
        <ul className="mt-3 space-y-2">
          {lines.map((line) => (
            <li key={line.key}>{line.quantity}× {line.name}</li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
