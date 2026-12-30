"use client";

import { api } from "@/lib/api";
import { formatEuro } from "@/lib/format";
import { useEffect, useMemo, useRef, useState } from "react";

type DirectoryCustomer = {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  addresses: Array<{ id: string; street: string; houseNumber: string; postalCode: string; city: string; extra: string; latitude: number | null; longitude: number | null }>;
};

type AddressHit = {
  street: string;
  houseNumber: string;
  postalCode: string;
  city: string;
  extra: string;
  latitude: number | null;
  longitude: number | null;
  orders: number;
  customers: Array<{ id: string; firstName: string; lastName: string; phone: string }>;
};

type MapHit = { id: string; label: string; street: string; postalCode: string; city: string; latitude: number; longitude: number };

function sameAddressQuery(value: string, query: string) {
  const hay = value.toLowerCase().replace(/\s+/g, " ").trim();
  const needle = query.toLowerCase().replace(/\s+/g, " ").trim();
  return hay.includes(needle);
}

type ProductHit = { id: string; sku: string; name: string; minPriceCents: number };
type ProductDetail = {
  id: string;
  name: string;
  variants: Array<{
    id: string;
    label: string;
    detail: string;
    priceCents: number;
    includedExtraCount: number;
    choiceGroups: Array<{ id: string; name: string; required: boolean; options: Array<{ id: string; label: string; priceCents: number }> }>;
    extras: Array<{ id: string; name: string; priceCents: number }>;
  }>;
};

type Line = {
  key: string;
  productId: string;
  variantId: string;
  name: string;
  variantLabel: string;
  quantity: number;
  extraIds: string[];
  extraNames: string[];
  choiceOptionIds: string[];
  choiceNames: string[];
  discountPercent: 0 | 5 | 10 | 15 | 20;
  staffPriceAdjustCents: number;
  staffPriceAdjustText: string;
  unitPriceCents: number;
  note: string;
};

const STAFF_DISCOUNTS = [0, 5, 10, 15, 20] as const;

function asStaffPercent(value: number): Line["discountPercent"] {
  return STAFF_DISCOUNTS.includes(value as Line["discountPercent"]) ? value as Line["discountPercent"] : 0;
}

function formatAdjustText(cents: number) {
  if (!cents) return "0";
  return String(cents / 100);
}

function stepStaffAdjustCents(current: number, direction: 1 | -1) {
  const next = current + direction * 50;
  if (next === 0) return 0;
  if (Math.abs(next) < 50) return direction < 0 ? -50 : 50;
  if (Math.abs(next) > 100000) return current;
  return next;
}

function parseStaffAdjustCents(raw: string) {
  const text = raw.trim().replace(",", ".");
  if (!text || text === "-" || text === "+" || text === "." || text === "-." || text === "+.") return null;
  if (!/^[+-]?(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  if (!Number.isFinite(cents)) return null;
  if (cents === 0) return 0;
  if (Math.abs(cents) < 50 || Math.abs(cents) > 100000) return null;
  return cents;
}

function extraCountsTowardIncluded(name: string) {
  return !/k[aä]serandf[uü]llung/i.test(name.trim());
}

function localUnitCents(variant: ProductDetail["variants"][number], choiceOptionIds: string[], extraIds: string[]) {
  const choiceCents = variant.choiceGroups.reduce((sum, group) => {
    const option = group.options.find((item) => choiceOptionIds.includes(item.id));
    return sum + (option?.priceCents ?? 0);
  }, 0);
  let freeUsed = 0;
  let extraCents = 0;
  for (const extra of variant.extras) {
    if (!extraIds.includes(extra.id)) continue;
    if (extraCountsTowardIncluded(extra.name) && freeUsed < variant.includedExtraCount) {
      freeUsed += 1;
      continue;
    }
    extraCents += extra.priceCents;
  }
  return variant.priceCents + choiceCents + extraCents;
}

function adjustedUnitCents(baseCents: number, discountPercent: number, adjustCents: number) {
  const discounted = discountPercent ? staffUnitCents(baseCents, discountPercent) : baseCents;
  return Math.max(0, discounted + adjustCents);
}

type Quote = {
  subtotalCents: number;
  discountCents: number;
  couponSummary?: string | null;
  deliveryFeeCents: number;
  totalCents: number;
  minimumOrderCents: number;
  lines?: Array<{ originalUnitPriceCents: number; unitPriceCents: number; quantity: number; lineTotalCents: number }>;
};

function staffUnitCents(cents: number, percent: number) {
  if (!percent) return cents;
  return Math.round((cents * (100 - percent)) / 100);
}

function lineUnitCents(line: Line, row?: { originalUnitPriceCents: number; unitPriceCents: number }) {
  if (row) return row.unitPriceCents;
  return adjustedUnitCents(line.unitPriceCents, line.discountPercent, line.staffPriceAdjustCents);
}

function phoneBill(quote: Quote | null, lines: Line[], quoteFresh: boolean) {
  const rows = quoteFresh ? quote?.lines ?? [] : [];
  const charged = lines.map((line, index) => {
    const row = rows.length === lines.length ? rows[index] : undefined;
    const unit = lineUnitCents(line, row);
    const original = (row?.originalUnitPriceCents ?? line.unitPriceCents) * line.quantity;
    return { charged: unit * line.quantity, original };
  });
  const subtotal = charged.reduce((sum, row) => sum + row.charged, 0);
  const discount = charged.reduce((sum, row) => sum + Math.max(0, row.original - row.charged), 0);
  const delivery = quote?.deliveryFeeCents ?? 0;
  return { subtotal, discount, delivery, total: subtotal + delivery };
}

const field = "mt-1 block w-full rounded-lg border border-neutral-200 px-3 py-2";

function skuMatches(sku: string, typed: string) {
  const norm = (value: string) => {
    const match = value.trim().toLowerCase().match(/^0*(\d+)([a-z])?$/);
    return match ? `${Number(match[1])}${match[2] ?? ""}` : value.trim().toLowerCase();
  };
  return norm(sku) === norm(typed);
}

function isQuickOrderName(value: string) {
  return value.trim() === "000000";
}

function splitStreetLine(value: string) {
  const text = value.trim();
  const match = text.match(/^(.*\p{L}.*?)\s+(\d+[a-zA-Z]?(?:\s*[-\/]\s*\d+[a-zA-Z]?)?)$/u);
  if (!match?.[1] || !match[2]) return { street: text, houseNumber: "" };
  return { street: match[1].trim().replace(/,+$/, "").trim(), houseNumber: match[2].replace(/\s+/g, "") };
}

function addressText(
  input: { street?: string; houseNumber?: string; postalCode?: string; city?: string; label?: string },
  typed = "",
) {
  const stored = splitStreetLine(input.street ?? "");
  const typedParts = splitStreetLine(typed);
  const road = stored.houseNumber ? stored.street : (input.street ?? "").trim();
  const sameStreet =
    Boolean(typedParts.street) &&
    Boolean(road) &&
    road.toLowerCase().startsWith(typedParts.street.toLowerCase().slice(0, Math.min(road.length, typedParts.street.length)));
  const number = (input.houseNumber ?? "").trim() || stored.houseNumber || (sameStreet ? typedParts.houseNumber : "");
  const name = road || (sameStreet ? typedParts.street : "") || (input.label ?? "").trim();
  const withNumber = number && name && !name.toLowerCase().endsWith(number.toLowerCase()) ? `${name} ${number}` : name;
  const place = [input.postalCode, input.city].filter(Boolean).join(" ");
  if (withNumber && place && withNumber.toLowerCase() !== place.toLowerCase()) return `${withNumber}, ${place}`;
  return withNumber || place;
}

export function PhoneOrderDesk() {
  const [source, setSource] = useState<"PHONE" | "WALK_IN">("PHONE");
  const [fulfillment, setFulfillment] = useState<"DELIVERY" | "PICKUP">("DELIVERY");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [street, setStreet] = useState("");
  const [houseNumber, setHouseNumber] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [city, setCity] = useState("");
  const [extra, setExtra] = useState("");
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [lookup, setLookup] = useState("");
  const [customers, setCustomers] = useState<DirectoryCustomer[]>([]);
  const [addressPool, setAddressPool] = useState<AddressHit[]>([]);
  const [mapPool, setMapPool] = useState<MapHit[]>([]);
  const [addressOpen, setAddressOpen] = useState(false);
  const [areas, setAreas] = useState<Array<{ id: string; locality: string; minimumOrderCents: number; deliveryFeeCents: number | null }>>([]);
  const [areaId, setAreaId] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const [productNote, setProductNote] = useState("");
  const [productLookup, setProductLookup] = useState(0);
  const [products, setProducts] = useState<ProductHit[]>([]);
  const handledProduct = useRef("");
  const commitProduct = useRef(false);
  const lookupDelay = useRef(350);
  const productInput = useRef<HTMLInputElement>(null);
  const productPanel = useRef<HTMLDivElement>(null);
  const sizeSelect = useRef<HTMLSelectElement>(null);
  const addLineRef = useRef<() => void>(() => undefined);
  const addingLine = useRef(false);

  function focusProductInput() {
    window.setTimeout(() => productInput.current?.focus(), 0);
  }

  function focusProductChoice() {
    window.setTimeout(() => {
      const target = sizeSelect.current ?? productPanel.current?.querySelector<HTMLElement>("select, input, button");
      if (target) target.focus();
      else window.setTimeout(() => sizeSelect.current?.focus(), 50);
    }, 0);
  }
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [variantId, setVariantId] = useState("");
  const [extraIds, setExtraIds] = useState<string[]>([]);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [quantity, setQuantity] = useState(1);
  const [itemNote, setItemNote] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [bulkDiscount, setBulkDiscount] = useState<Line["discountPercent"]>(0);
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "PAYPAL">("CASH");
  const [paypalOn, setPaypalOn] = useState(false);
  const [notes, setNotes] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quotedKey, setQuotedKey] = useState("");
  const [quoteError, setQuoteError] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [history, setHistory] = useState<Array<{ id: string; orderCode: string; createdAt: string; totalCents: number; status: string; source?: string; archivedAt?: string | null }>>([]);

  const variant = product?.variants.find((item) => item.id === variantId) ?? product?.variants[0];

  useEffect(() => {
    api<Array<{ method: string; available: boolean }>>("/api/payments/methods")
      .then((methods) => setPaypalOn(methods.some((method) => method.method === "PAYPAL" && method.available)))
      .catch(() => setPaypalOn(false));
  }, []);

  useEffect(() => {
    const term = lookup.trim();
    if (term.length < 1) { setCustomers([]); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<{ items: DirectoryCustomer[] }>(`/api/admin/directory/search?q=${encodeURIComponent(term)}`, { signal: controller.signal })
        .then((result) => setCustomers(result.items))
        .catch((caught: unknown) => {
          if (caught instanceof DOMException && caught.name === "AbortError") return;
          setCustomers([]);
        });
    }, 200);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [lookup]);

  const streetQuery = street.trim();
  const addressQuery = streetQuery.length >= 2 ? streetQuery : streetQuery.slice(0, 1).toLowerCase();
  const visibleAddresses = useMemo(() => {
    if (!addressOpen || !streetQuery) return [];
    return addressPool.filter((item) => sameAddressQuery(`${item.street} ${item.houseNumber} ${item.postalCode} ${item.city}`, streetQuery)).slice(0, 20);
  }, [addressOpen, addressPool, streetQuery]);
  const visibleMap = useMemo(() => {
    if (!addressOpen || !streetQuery) return [];
    const seen = new Set(visibleAddresses.map((item) => `${item.street} ${item.houseNumber}`.toLowerCase()));
    return mapPool
      .filter((hit) => sameAddressQuery(`${hit.street} ${hit.label} ${hit.postalCode} ${hit.city}`, streetQuery))
      .filter((hit) => !seen.has(hit.street.toLowerCase()))
      .slice(0, 8);
  }, [addressOpen, mapPool, streetQuery, visibleAddresses]);

  useEffect(() => {
    if (!addressQuery) { setAddressPool([]); setMapPool([]); return; }
    const controller = new AbortController();
    const ignore = (caught: unknown) => caught instanceof DOMException && caught.name === "AbortError";
    const timer = window.setTimeout(() => {
      api<{ items: AddressHit[] }>(`/api/admin/directory/addresses?q=${encodeURIComponent(addressQuery)}`, { signal: controller.signal })
        .then((result) => setAddressPool(result.items))
        .catch((caught: unknown) => { if (!ignore(caught)) setAddressPool([]); });
      if (fulfillment === "DELIVERY") {
        api<{ suggestions: MapHit[] }>(`/api/delivery/suggest?q=${encodeURIComponent(addressQuery)}`, { signal: controller.signal })
          .then((result) => setMapPool(result.suggestions ?? []))
          .catch((caught: unknown) => { if (!ignore(caught)) setMapPool([]); });
      } else {
        setMapPool([]);
      }
    }, addressQuery.length >= 2 ? 250 : 0);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [addressQuery, fulfillment]);

  function appendProduct(next: ProductDetail, chosen: ProductDetail["variants"][number]) {
    const choiceOptionIds = chosen.choiceGroups
      .map((group) => (group.required ? group.options[0]?.id : ""))
      .filter((id): id is string => Boolean(id));
    setLines((current) => [...current, {
      key: crypto.randomUUID(),
      productId: next.id,
      variantId: chosen.id,
      name: next.name,
      variantLabel: chosen.label,
      quantity: 1,
      extraIds: [],
      extraNames: [],
      choiceOptionIds,
      choiceNames: chosen.choiceGroups.flatMap((group) => (group.required && group.options[0]?.label ? [group.options[0].label] : [])),
      discountPercent: bulkDiscount,
      staffPriceAdjustCents: 0,
      staffPriceAdjustText: "0",
      unitPriceCents: localUnitCents(chosen, choiceOptionIds, []),
      note: "",
    }]);
    setProduct(null);
    setVariantId("");
    setExtraIds([]);
    setChoices({});
    setQuantity(1);
    setItemNote("");
    setProducts([]);
    setProductQuery("");
    setProductNote(`${next.name} wurde hinzugefügt.`);
    focusProductInput();
  }

  function choiceDefaults(nextVariant: ProductDetail["variants"][number]) {
    const defaults: Record<string, string> = {};
    for (const group of nextVariant.choiceGroups) {
      const first = group.options[0]?.id;
      if (group.required && first) defaults[group.id] = first;
    }
    return defaults;
  }

  function showProduct(next: ProductDetail) {
    const nextVariant = next.variants[0];
    if (!nextVariant) return;
    setProduct(next);
    setVariantId(nextVariant.id);
    setChoices(choiceDefaults(nextVariant));
    setExtraIds([]);
    setQuantity(1);
    setItemNote("");
    setProducts([]);
    setProductQuery("");
    setProductNote(next.variants.length > 1 ? `${next.name}: Größe wählen, dann Enter.` : `${next.name}: Auswahl prüfen, dann Enter.`);
    focusProductChoice();
  }

  function placeProduct(next: ProductDetail, commit = false) {
    const nextVariant = next.variants[0];
    if (!nextVariant) return;
    const required = nextVariant.choiceGroups.some((group) => group.required);
    if (!commit && (next.variants.length > 1 || required)) {
      showProduct(next);
      return;
    }
    appendProduct(next, nextVariant);
  }

  useEffect(() => {
    const term = productQuery.trim();
    const menuNumber = /^0*\d+[a-zA-Z]?$/.test(term);
    if (!term || (!menuNumber && term.length < 2)) { setProducts([]); return; }
    const controller = new AbortController();
    const delay = lookupDelay.current;
    lookupDelay.current = 350;
    const timer = window.setTimeout(() => {
      api<{ items: ProductHit[]; exactId: string | null }>(`/api/admin/phone-orders/products?q=${encodeURIComponent(term)}`, { signal: controller.signal })
        .then((result) => {
          const commit = commitProduct.current;
          commitProduct.current = false;
          const typed = commit
            ? result.items.find((item) => skuMatches(item.sku, term)) ?? (result.items.length === 1 ? result.items[0] : undefined)
            : undefined;
          const chosenId = result.exactId ?? typed?.id ?? null;
          if (!chosenId) {
            setProducts(result.items);
            setProductNote(menuNumber && !result.items.length ? "Keine Speise mit dieser Nummer." : commit && result.items.length ? "Bitte die genaue Nummer wählen." : "");
            return;
          }
          if (handledProduct.current === `${term}:${chosenId}`) return;
          handledProduct.current = `${term}:${chosenId}`;
          setProducts([]);
          return api<ProductDetail>(`/api/admin/phone-orders/products/${chosenId}`, { signal: controller.signal }).then((detail) => placeProduct(detail, commit));
        })
        .catch((caught: unknown) => {
          if (caught instanceof DOMException && caught.name === "AbortError") return;
          setProducts([]);
          setProductNote(caught instanceof Error ? caught.message : "Produkt nicht gefunden.");
        });
    }, delay);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
    // placeProduct only writes state for the number that was just typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productQuery, productLookup]);

  useEffect(() => {
    if (fulfillment !== "DELIVERY" || postalCode.trim().length < 4) { setAreas([]); return; }
    api<{ matches: Array<{ id: string; locality: string; minimumOrderCents: number; deliveryFeeCents: number | null }> }>("/api/delivery/check", {
      method: "POST",
      body: JSON.stringify({ postalCode: postalCode.trim(), city }),
    })
      .then((result) => {
        setAreas(result.matches ?? []);
        setAreaId((current) => current && result.matches?.some((area) => area.id === current) ? current : result.matches?.[0]?.id ?? "");
      })
      .catch(() => setAreas([]));
  }, [postalCode, city, fulfillment]);

  const quickOrder = isQuickOrderName(name);
  const quoteFulfillment = quickOrder ? "PICKUP" : fulfillment;
  const quoteBody = useMemo(() => ({
    fulfillment: quoteFulfillment,
    postalCode: quoteFulfillment === "DELIVERY" ? postalCode.trim() : "",
    deliveryAreaId: quoteFulfillment === "DELIVERY" ? areaId || undefined : undefined,
    latitude: quoteFulfillment === "DELIVERY" && latitude != null ? latitude : undefined,
    longitude: quoteFulfillment === "DELIVERY" && longitude != null ? longitude : undefined,
    items: lines.map((line) => ({
      productId: line.productId,
      variantId: line.variantId,
      quantity: line.quantity,
      choiceOptionIds: line.choiceOptionIds,
      extraIds: line.extraIds,
      discountPercent: line.discountPercent,
      staffPriceAdjustCents: line.staffPriceAdjustCents,
    })),
  }), [quoteFulfillment, postalCode, areaId, latitude, longitude, lines]);

  const quoteKey = JSON.stringify(quoteBody);
  const quoteFresh = Boolean(quote && quotedKey === quoteKey);

  useEffect(() => {
    if (!lines.length) { setQuote(null); setQuotedKey(""); setQuoteError(""); return; }
    const timer = window.setTimeout(() => {
      api<Quote>("/api/admin/phone-orders/quote", { method: "POST", body: JSON.stringify(quoteBody) })
        .then((next) => { setQuote(next); setQuotedKey(quoteKey); setQuoteError(""); })
        .catch((caught) => { setQuote(null); setQuotedKey(""); setQuoteError(caught instanceof Error ? caught.message : "Die Summe konnte nicht berechnet werden."); });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [quoteBody, quoteKey, lines.length]);

  function applyCustomer(customer: DirectoryCustomer) {
    setCustomerId(customer.id || null);
    setName(`${customer.firstName} ${customer.lastName}`.trim());
    setPhone(customer.phone);
    setEmail(customer.email);
    setLookup("");
    setCustomers([]);
    const address = customer.addresses.find((item) => item.street.trim() || item.houseNumber.trim()) ?? customer.addresses[0];
    if (address) applyAddress(address);
    if (!customer.id) { setHistory([]); return; }
    api<{ orders: Array<{ id: string; orderCode: string; createdAt: string; totalCents: number; status: string; source?: string; archivedAt?: string | null }> }>(`/api/admin/directory/${customer.id}/orders`)
      .then((result) => setHistory(result.orders))
      .catch(() => setHistory([]));
  }

  function applyAddress(address: { street: string; houseNumber?: string; postalCode: string; city: string; extra?: string; latitude?: number | null; longitude?: number | null }) {
    const stored = splitStreetLine(address.street);
    const number = (address.houseNumber ?? "").trim() || stored.houseNumber;
    const road = stored.houseNumber ? stored.street : address.street.trim();
    setStreet(number && road && !road.toLowerCase().endsWith(number.toLowerCase()) ? `${road} ${number}` : road);
    setHouseNumber(number);
    setPostalCode(address.postalCode);
    setCity(address.city);
    setExtra(address.extra ?? "");
    setLatitude(address.latitude ?? null);
    setLongitude(address.longitude ?? null);
    setLookup("");
    setAddressOpen(false);
  }

  function splitName(value: string) {
    const parts = value.trim().split(/\s+/).filter(Boolean);
    return { firstName: parts[0] ?? "", lastName: parts.slice(1).join(" ") || "—" };
  }

  function addressPayload() {
    return {
      street: (houseNumber.trim() && street.trim().toLowerCase().endsWith(houseNumber.trim().toLowerCase())
        ? street.trim().slice(0, -houseNumber.trim().length).trim()
        : street.trim()) || street.trim(),
      houseNumber: houseNumber.trim() || splitStreetLine(street).houseNumber,
      extra: extra.trim(),
      postalCode: postalCode.trim(),
      city: city.trim(),
      latitude: latitude ?? undefined,
      longitude: longitude ?? undefined,
    };
  }

  function addLine() {
    if (addingLine.current || !product) return;
    const chosenId = sizeSelect.current?.value || variantId;
    const chosen = product.variants.find((item) => item.id === chosenId) ?? variant;
    if (!chosen) return;
    addingLine.current = true;
    const pickedChoices = { ...choices };
    for (const select of productPanel.current?.querySelectorAll<HTMLSelectElement>("select[data-choice]") ?? []) {
      if (select.dataset.choice) pickedChoices[select.dataset.choice] = select.value;
    }
    const choiceOptionIds = chosen.choiceGroups.map((group) => pickedChoices[group.id]).filter(Boolean);
    setLines((current) => [...current, {
      key: crypto.randomUUID(),
      productId: product.id,
      variantId: chosen.id,
      name: product.name,
      variantLabel: chosen.label,
      quantity,
      extraIds,
      extraNames: chosen.extras.filter((extra) => extraIds.includes(extra.id)).map((extra) => extra.name),
      choiceOptionIds,
      choiceNames: chosen.choiceGroups.flatMap((group) => {
        const selected = group.options.find((option) => option.id === pickedChoices[group.id]);
        return selected ? [selected.label] : [];
      }),
      discountPercent: bulkDiscount,
      staffPriceAdjustCents: 0,
      staffPriceAdjustText: "0",
      unitPriceCents: localUnitCents(chosen, choiceOptionIds, extraIds),
      note: itemNote.trim(),
    }]);
    setProduct(null);
    setProductQuery("");
    setExtraIds([]);
    setChoices({});
    setQuantity(1);
    setItemNote("");
    setProducts([]);
    setProductNote(`${product.name} wurde hinzugefügt.`);
    addingLine.current = false;
    focusProductInput();
  }
  addLineRef.current = addLine;

  useEffect(() => {
    if (!product) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.repeat || event.isComposing || event.defaultPrevented) return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target === productInput.current) return;
      if (target.closest("textarea")) return;
      if (target instanceof HTMLButtonElement) return;
      const field = target.closest("input, select");
      if (field instanceof HTMLInputElement && field !== productInput.current && !productPanel.current?.contains(field)) return;
      if (field instanceof HTMLSelectElement && !productPanel.current?.contains(field)) return;
      if (!field && target !== document.body && target !== document.documentElement) return;
      event.preventDefault();
      addLineRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [product]);

  async function saveCustomer() {
    if (quickOrder) {
      setError("000000 ist eine Schnellbestellung. Bitte einen echten Kundennamen eingeben.");
      return;
    }
    const person = splitName(name);
    if (!person.firstName || phone.trim().length < 6) {
      setError("Name und Telefonnummer sind erforderlich, um den Kunden zu speichern.");
      return;
    }
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const saved = await api<DirectoryCustomer>("/api/admin/directory", {
        method: "POST",
        body: JSON.stringify({
          id: customerId ?? undefined,
          ...person,
          phone: phone.trim(),
          email: email.trim(),
          ...addressPayload(),
        }),
      });
      setCustomerId(saved.id);
      setSuccess("Kunde wurde gespeichert.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Der Kunde wurde nicht gespeichert.");
    } finally {
      setBusy(false);
    }
  }

  function resetForm() {
    setSource("PHONE");
    setFulfillment("DELIVERY");
    setName("");
    setPhone("");
    setEmail("");
    setStreet("");
    setHouseNumber("");
    setPostalCode("");
    setCity("");
    setExtra("");
    setLatitude(null);
    setLongitude(null);
    setCustomerId(null);
    setLookup("");
    setCustomers([]);
    setAddressPool([]);
    setMapPool([]);
    setAddressOpen(false);
    setAreas([]);
    setAreaId("");
    setProductQuery("");
    setProductNote("");
    setProducts([]);
    handledProduct.current = "";
    commitProduct.current = false;
    setProduct(null);
    setVariantId("");
    setExtraIds([]);
    setChoices({});
    setQuantity(1);
    setItemNote("");
    setLines([]);
    setBulkDiscount(0);
    setPaymentMethod("CASH");
    setNotes("");
    setQuote(null);
    setQuotedKey("");
    setQuoteError("");
    setError("");
    setSuccess("");
    setHistory([]);
    setKey(crypto.randomUUID());
  }

  function takeProduct(id: string, commit = false) {
    handledProduct.current = "";
    commitProduct.current = false;
    setProducts([]);
    setProductQuery("");
    api<ProductDetail>(`/api/admin/phone-orders/products/${id}`)
      .then((detail) => placeProduct(detail, commit))
      .catch((caught) => setProductNote(caught instanceof Error ? caught.message : "Produkt nicht gefunden."));
  }

  async function submit() {
    const person = splitName(name);
    if (!lines.length) {
      setError("Mindestens ein Produkt ist erforderlich.");
      return;
    }
    if (!quickOrder && (!person.firstName || phone.trim().length < 6)) {
      setError("Name, Telefonnummer und mindestens ein Produkt sind erforderlich.");
      return;
    }
    const orderFulfillment = quickOrder ? "PICKUP" : fulfillment;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const order = await api<{ orderCode: string }>(`/api/admin/phone-orders`, {
        method: "POST",
        body: JSON.stringify({
          idempotencyKey: key,
          source,
          fulfillment: orderFulfillment,
          postalCode: orderFulfillment === "DELIVERY" ? postalCode.trim() : "",
          deliveryAreaId: orderFulfillment === "DELIVERY" ? areaId : undefined,
          latitude: orderFulfillment === "DELIVERY" ? latitude ?? undefined : undefined,
          longitude: orderFulfillment === "DELIVERY" ? longitude ?? undefined : undefined,
          customer: quickOrder
            ? { firstName: "000000", lastName: "—", phone: "000000", email: "" }
            : { ...person, phone: phone.trim(), email: email.trim() },
          address: orderFulfillment === "DELIVERY"
            ? addressPayload()
            : { street: "", postalCode: "", city: "" },
          notes,
          paymentMethod,
          items: lines.map((line) => ({
            productId: line.productId,
            variantId: line.variantId,
            quantity: line.quantity,
            choiceOptionIds: line.choiceOptionIds,
            extraIds: line.extraIds,
            note: line.note,
            discountPercent: line.discountPercent,
            staffPriceAdjustCents: line.staffPriceAdjustCents,
          })),
        }),
      });
      setSuccess("Bestellung wurde gespeichert. Der Bon geht an den Drucker.");
      setLines([]);
      setBulkDiscount(0);
      setNotes("");
      setQuote(null);
      setQuotedKey("");
      setKey(crypto.randomUUID());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Die Bestellung wurde nicht erstellt.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(20rem,0.9fr)]">
      <section className="space-y-4 rounded-xl border border-neutral-200 bg-white p-4">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setSource("PHONE")} className={`rounded-lg px-3 py-2 text-sm ${source === "PHONE" ? "bg-[#1C1F22] text-white" : "border border-neutral-200"}`}>Telefon</button>
          <button type="button" onClick={() => setSource("WALK_IN")} className={`rounded-lg px-3 py-2 text-sm ${source === "WALK_IN" ? "bg-[#1C1F22] text-white" : "border border-neutral-200"}`}>Vor Ort</button>
          <button type="button" onClick={() => setFulfillment("DELIVERY")} className={`rounded-lg px-3 py-2 text-sm ${fulfillment === "DELIVERY" ? "bg-[#1C1F22] text-white" : "border border-neutral-200"}`}>Lieferung</button>
          <button type="button" onClick={() => setFulfillment("PICKUP")} className={`rounded-lg px-3 py-2 text-sm ${fulfillment === "PICKUP" ? "bg-[#1C1F22] text-white" : "border border-neutral-200"}`}>Abholung</button>
          <div className="ml-auto flex flex-wrap gap-2">
            <button type="button" onClick={resetForm} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm">Neu</button>
            <button type="button" disabled={busy} onClick={() => void saveCustomer()} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm disabled:opacity-40">Kunde speichern</button>
            <button type="button" disabled={busy || !lines.length} onClick={() => void submit()} className="rounded-lg bg-[#C8102E] px-3 py-2 text-sm font-medium text-white disabled:opacity-40">
              {busy ? "Wird gespeichert…" : "Speichern und drucken"}
            </button>
          </div>
        </div>
        {error ? <p className="text-sm text-[#C8102E]">{error}</p> : null}
        {success ? <p className="text-sm text-green-800">{success}</p> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Telefonnummer
            <input value={phone} onChange={(event) => { setPhone(event.target.value); setLookup(event.target.value); }} className={field} autoComplete="off" inputMode="tel" />
          </label>
          <label className="text-sm">Name
            <input value={name} onChange={(event) => {
              const next = event.target.value;
              setName(next);
              setCustomerId(null);
              setLookup(next);
              if (isQuickOrderName(next)) setFulfillment("PICKUP");
            }} className={field} autoComplete="off" />
          </label>
          <label className="text-sm sm:col-span-2">Straße / Adresse
            <input value={street} onChange={(event) => { setStreet(event.target.value); setLatitude(null); setLongitude(null); setLookup(event.target.value); setAddressOpen(true); }} className={field} autoComplete="off" />
          </label>
        </div>
        {customers.length ? (
          <ul className="rounded-lg border border-neutral-200">
            {customers.map((customer, index) => {
              const address = customer.addresses.find((item) => item.street.trim() || item.houseNumber.trim());
              return (
                <li key={`${customer.id || "order"}-${customer.phone}-${index}`}>
                  <button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-neutral-50" onClick={() => applyCustomer(customer)}>
                    <span className="font-medium">{customer.firstName} {customer.lastName}</span>
                    <span className="mt-0.5 block text-neutral-500">{[customer.phone, address ? addressText(address) : ""].filter(Boolean).join(" · ")}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
        {fulfillment === "DELIVERY" ? (
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="text-sm">Hausnr. <input value={houseNumber} onChange={(event) => setHouseNumber(event.target.value)} className={field} /></label>
            <label className="text-sm">PLZ <input value={postalCode} onChange={(event) => setPostalCode(event.target.value)} className={field} /></label>
            <label className="text-sm sm:col-span-2">Ort <input value={city} onChange={(event) => setCity(event.target.value)} className={field} /></label>
          </div>
        ) : null}
        {visibleAddresses.length ? (
          <ul className="rounded-lg border border-neutral-200">
            {visibleAddresses.map((item) => (
              <li key={`${item.street}-${item.houseNumber}-${item.postalCode}-${item.city}`}>
                <button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-neutral-50" onClick={() => {
                  const person = item.customers[0];
                  if (person) {
                    applyCustomer({
                      id: person.id,
                      firstName: person.firstName,
                      lastName: person.lastName,
                      phone: person.phone,
                      email: "",
                      addresses: [{ id: `${item.street}-${item.postalCode}`, street: item.street, houseNumber: item.houseNumber, postalCode: item.postalCode, city: item.city, extra: item.extra, latitude: item.latitude, longitude: item.longitude }],
                    });
                    return;
                  }
                  applyAddress(item);
                }}>{addressText(item)}</button>
              </li>
            ))}
          </ul>
        ) : null}
        {visibleMap.length ? (
          <ul className="rounded-lg border border-neutral-200">
            {visibleMap.map((hit) => (
              <li key={hit.id}>
                <button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-neutral-50" onClick={() => applyAddress({ ...hit, houseNumber: splitStreetLine(hit.street).houseNumber || splitStreetLine(street).houseNumber })}>{addressText(hit, street)}</button>
              </li>
            ))}
          </ul>
        ) : null}
        {fulfillment === "DELIVERY" && areas.length > 1 ? (
          <label className="text-sm">Liefergebiet
            <select value={areaId} onChange={(event) => setAreaId(event.target.value)} className={field}>
              {areas.map((area) => <option key={area.id} value={area.id}>{area.locality}</option>)}
            </select>
          </label>
        ) : null}
        {quickOrder ? <p className="text-sm text-neutral-600">Schnellbestellung: Telefon und Adresse sind nicht nötig.</p> : null}
        {history.some((order) => !order.archivedAt) ? (
          <div className="text-sm">
            <p className="font-medium">Bisherige Bestellungen</p>
            <ul className="mt-1 space-y-1 text-neutral-600">
              {history.filter((order) => !order.archivedAt).slice(0, 6).map((order) => (
                <li key={order.id}>{new Date(order.createdAt).toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" })} · {formatEuro(order.totalCents)}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <div>
          <label className="text-sm">Produkt
            <input
              ref={productInput}
              value={productQuery}
              onChange={(event) => { handledProduct.current = ""; commitProduct.current = false; setProductQuery(event.target.value); }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                const term = productQuery.trim();
                if (product && (!term || term === product.name)) {
                  addLine();
                  return;
                }
                if (!term) return;
                const exact = products.find((item) => skuMatches(item.sku, term));
                const only = products.length === 1 ? products[0] : undefined;
                if (exact || only) {
                  takeProduct((exact ?? only)!.id, true);
                  return;
                }
                commitProduct.current = true;
                handledProduct.current = "";
                lookupDelay.current = 0;
                setProductQuery(term);
                setProductLookup((current) => current + 1);
              }}
              placeholder="Name oder Nummer, z. B. 102"
              className={field}
            />
          </label>
          {productNote ? <p className={`mt-2 text-sm ${productNote.startsWith("Keine") || productNote.includes("nicht") ? "text-[#C8102E]" : "text-neutral-600"}`}>{productNote}</p> : null}
          {products.length ? (
            <ul className="mt-2 rounded-lg border border-neutral-200">
              {products.map((item) => (
                <li key={item.id}>
                  <button type="button" className="flex w-full justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-neutral-50" onClick={() => {
                    api<ProductDetail>(`/api/admin/phone-orders/products/${item.id}`).then(showProduct).catch((caught) => setError(caught instanceof Error ? caught.message : "Produkt nicht gefunden."));
                  }}>
                    <span>Nr. {item.sku} · {item.name}</span><span>{formatEuro(item.minPriceCents)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {product && variant ? (
            <div ref={productPanel} className="mt-3 space-y-2 rounded-lg border border-neutral-200 p-3">
              <label className="text-sm">Größe
                <select ref={sizeSelect} value={variant.id} onChange={(event) => {
                  const nextVariant = product.variants.find((item) => item.id === event.target.value) ?? product.variants[0];
                  setVariantId(event.target.value);
                  setExtraIds([]);
                  setChoices(nextVariant ? choiceDefaults(nextVariant) : {});
                }} className={field}>
                  {product.variants.map((item) => <option key={item.id} value={item.id}>{item.label} {item.detail} · {formatEuro(item.priceCents)}</option>)}
                </select>
              </label>
              {variant.choiceGroups.map((group) => (
                <label key={group.id} className="text-sm">{group.name}
                  <select data-choice={group.id} value={choices[group.id] ?? ""} onChange={(event) => setChoices((current) => ({ ...current, [group.id]: event.target.value }))} className={field}>
                    <option value="">{group.required ? "Bitte wählen" : "Keine"}</option>
                    {group.options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                  </select>
                </label>
              ))}
              {variant.extras.length ? (
                <div className="flex flex-wrap gap-2 text-sm">
                  {variant.extras.map((item) => (
                    <label key={item.id} className="flex items-center gap-2 rounded border border-neutral-200 px-2 py-1">
                      <input type="checkbox" checked={extraIds.includes(item.id)} onChange={(event) => setExtraIds((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} />
                      {item.name} {formatEuro(item.priceCents)}
                    </label>
                  ))}
                </div>
              ) : null}
              <div className="flex gap-2">
                <label className="text-sm">Menge <input type="number" min={1} max={50} value={quantity} onChange={(event) => setQuantity(Number(event.target.value) || 1)} className="mt-1 w-20 rounded-lg border border-neutral-200 px-2 py-2" /></label>
                <label className="flex-1 text-sm">Hinweis <input value={itemNote} onChange={(event) => setItemNote(event.target.value)} className={field} /></label>
              </div>
              <button type="button" onClick={addLine} className="rounded-lg bg-[#1C1F22] px-3 py-2 text-sm text-white">Hinzufügen</button>
            </div>
          ) : null}
        </div>
      </section>
      <section className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Bestellung</h2>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Rabatt für alle Artikel">
            {STAFF_DISCOUNTS.map((percent) => {
              const active = lines.length > 0 && lines.every((line) => line.discountPercent === percent);
              return (
                <button
                  key={percent}
                  type="button"
                  disabled={!lines.length}
                  onClick={() => {
                    setBulkDiscount(percent);
                    setLines((current) => current.map((line) => ({ ...line, discountPercent: percent })));
                  }}
                  className={`rounded-lg px-2 py-1 text-xs ${active ? "bg-[#1C1F22] text-white" : "border border-neutral-200"} disabled:opacity-40`}
                >
                  {percent ? `${percent} %` : "Aus"}
                </button>
              );
            })}
          </div>
        </div>
        {lines.map((line, index) => {
          const extras = [...line.choiceNames, ...line.extraNames, line.note].filter(Boolean);
          const row = quoteFresh ? quote?.lines?.[index] : undefined;
          const unit = lineUnitCents(line, row);
          const lineTotal = unit * line.quantity;
          return (
            <div key={line.key} className="border-b border-neutral-100 pb-3 text-sm">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <label className="text-neutral-500">Menge
                  <input type="number" min={1} max={50} value={line.quantity} onChange={(event) => setLines((current) => current.map((item) => item.key === line.key ? { ...item, quantity: Number(event.target.value) || 1 } : item))} className="mt-1 block w-16 rounded border border-neutral-200 px-2 py-1" />
                </label>
                <label className="text-neutral-500">Rabatt
                  <select value={line.discountPercent} onChange={(event) => {
                    const discountPercent = asStaffPercent(Number(event.target.value));
                    const next = lines.map((item) => item.key === line.key ? { ...item, discountPercent } : item);
                    setLines(next);
                    if (next.every((item) => item.discountPercent === discountPercent)) setBulkDiscount(discountPercent);
                  }} className="mt-1 block rounded border border-neutral-200 px-2 py-1">
                    <option value={0}>Aus</option>
                    <option value={5}>5 %</option>
                    <option value={10}>10 %</option>
                    <option value={15}>15 %</option>
                    <option value={20}>20 %</option>
                  </select>
                </label>
                <label className="text-neutral-500">Zutatenpreis
                  <input
                    type="number"
                    step={0.5}
                    value={line.staffPriceAdjustText}
                    inputMode="decimal"
                    placeholder="0.5"
                    onChange={(event) => {
                      const text = event.target.value;
                      const cents = parseStaffAdjustCents(text);
                      setLines((current) => current.map((item) => item.key === line.key ? { ...item, staffPriceAdjustText: text, staffPriceAdjustCents: cents ?? item.staffPriceAdjustCents } : item));
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                      event.preventDefault();
                      const cents = stepStaffAdjustCents(line.staffPriceAdjustCents, event.key === "ArrowUp" ? 1 : -1);
                      setLines((current) => current.map((item) => item.key === line.key ? { ...item, staffPriceAdjustCents: cents, staffPriceAdjustText: formatAdjustText(cents) } : item));
                    }}
                    onBlur={() => setLines((current) => current.map((item) => {
                      if (item.key !== line.key) return item;
                      const cents = parseStaffAdjustCents(item.staffPriceAdjustText) ?? item.staffPriceAdjustCents;
                      return { ...item, staffPriceAdjustCents: cents, staffPriceAdjustText: formatAdjustText(cents) };
                    }))}
                    className="mt-1 block w-28 rounded border border-neutral-200 px-2 py-1"
                  />
                </label>
                <button type="button" className="text-[#C8102E]" onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}>Entfernen</button>
              </div>
              <p className="mt-2">{line.name}{line.variantLabel ? ` · ${line.variantLabel}` : ""} · {formatEuro(lineTotal)}</p>
              {extras.length ? <p className="text-neutral-500">{extras.join(", ")}</p> : null}
            </div>
          );
        })}
        {!lines.length ? <p className="text-sm text-neutral-500">Noch keine Produkte.</p> : null}
        <label className="text-sm">Hinweis zur Bestellung <input value={notes} onChange={(event) => setNotes(event.target.value)} className={field} /></label>
        <div className="flex gap-2">
          <button type="button" onClick={() => setPaymentMethod("CASH")} className={`rounded-lg px-3 py-2 text-sm ${paymentMethod === "CASH" ? "bg-[#1C1F22] text-white" : "border border-neutral-200"}`}>Barzahlung</button>
          {paypalOn ? <button type="button" onClick={() => setPaymentMethod("PAYPAL")} className={`rounded-lg px-3 py-2 text-sm ${paymentMethod === "PAYPAL" ? "bg-[#1C1F22] text-white" : "border border-neutral-200"}`}>PayPal</button> : null}
        </div>
        {lines.length ? (
          <div className="text-sm">
            <p>Zwischensumme {formatEuro(phoneBill(quote, lines, quoteFresh).subtotal)}</p>
            {phoneBill(quote, lines, quoteFresh).discount ? <p>Rabatt {formatEuro(phoneBill(quote, lines, quoteFresh).discount)}</p> : null}
            <p>Lieferung {formatEuro(phoneBill(quote, lines, quoteFresh).delivery)}</p>
            <p className="mt-1 font-medium">Summe {formatEuro(phoneBill(quote, lines, quoteFresh).total)}</p>
          </div>
        ) : null}
        {quoteError ? <p className="text-sm text-[#C8102E]">{quoteError}</p> : null}
      </section>
    </div>
  );
}
