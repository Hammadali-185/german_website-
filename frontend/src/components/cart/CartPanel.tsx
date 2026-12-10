"use client";

import { CartCatalogSync } from "@/components/cart/CartCatalogSync";
import { PriceTag } from "@/components/products/PriceTag";
import { api } from "@/lib/api";
import { formatEuro } from "@/lib/format";
import { priceCartLine, useCart, type CartLine } from "@/store/cart";
import type { Product } from "@/types/catalog";
import { priceLine } from "@pizzablitz/shared";
import { Minus, Plus, ShoppingBag, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

function originalLineTotal(line: CartLine) {
  return priceLine({
    basePriceCents: line.originalBasePriceCents ?? line.basePriceCents,
    choices: line.choices,
    extras: line.extras,
    includedExtraCount: line.includedExtraCount,
    quantity: line.quantity,
  }).lineTotalCents;
}

export function CartPanel({ onClose }: { onClose?: () => void }) {
  const lines = useCart((state) => state.lines);
  const setQuantity = useCart((state) => state.setQuantity);
  const remove = useCart((state) => state.remove);
  const subtotal = lines.reduce((sum, line) => sum + priceCartLine(line).lineTotalCents, 0);
  const originalSubtotal = lines.reduce((sum, line) => sum + originalLineTotal(line), 0);
  const savings = originalSubtotal - subtotal;
  const [priceNote, setPriceNote] = useState("");
  const replaceLines = useCart((state) => state.replaceLines);

  useEffect(() => {
    if (!lines.length) return;
    let cancelled = false;
    api<Product[]>("/api/products?full=true")
      .then((products) => {
        if (cancelled) return;
        let changed = false;
        const next = lines.map((line) => {
          const variant = products.find((product) => product.id === line.productId)?.variants.find((entry) => entry.id === line.variantId);
          if (!variant) return line;
          const original = variant.originalPriceCents ?? variant.priceCents;
          const percent = variant.discountPercent ?? 0;
          if (line.basePriceCents === variant.priceCents && (line.originalBasePriceCents ?? line.basePriceCents) === original && (line.discountPercent ?? 0) === percent) {
            return line;
          }
          changed = true;
          return { ...line, basePriceCents: variant.priceCents, originalBasePriceCents: original, discountPercent: percent };
        });
        if (changed) {
          replaceLines(next);
          setPriceNote("Die Preise wurden mit den aktuellen Rabatten abgeglichen.");
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [lines, replaceLines]);
  const orderingEnabled = lines.every(
    (line) => line.orderingEnabled && !line.productId.startsWith("file-") && !line.variantId.startsWith("file-"),
  );

  return (
    <div className="flex h-full flex-col bg-cream">
      <CartCatalogSync />
      <div className="flex items-center justify-between border-b border-ink/10 px-5 py-4">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-mute">Warenkorb</p>
          <p className="font-display text-2xl">{lines.reduce((sum, line) => sum + line.quantity, 0)} Artikel</p>
        </div>
        {onClose ? (
          <button type="button" onClick={onClose} aria-label="Warenkorb schließen" className="grid h-10 w-10 place-items-center border border-ink/10">
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {lines.length === 0 ? (
          <div className="grid min-h-40 place-items-center text-center text-sm text-mute">
            <ShoppingBag className="mx-auto mb-3 h-6 w-6" />
            Dein Warenkorb ist leer.
          </div>
        ) : (
          lines.map((line) => {
            const priced = priceCartLine(line);
            return (
              <article key={line.key} className="border-b border-ink/10 pb-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-medium">{line.name}</h3>
                    <p className="text-sm text-mute">
                      Nr. {line.sku} · {line.variantLabel}
                    </p>
                  </div>
                  <button type="button" onClick={() => remove(line.key)} className="text-xs text-mute underline">
                    Entfernen
                  </button>
                </div>
                {line.choices.length > 0 ? <p className="mt-2 text-sm text-mute">{line.choices.map((choice) => choice.label).join(", ")}</p> : null}
                {line.extras.length > 0 ? (
                  <p className="mt-1 text-sm text-mute">Extras: {line.extras.map((extra) => extra.name).join(", ")}</p>
                ) : null}
                <div className="mt-3 flex items-center justify-between">
                  <div className="flex items-center border border-ink/15">
                    <button type="button" className="grid h-11 w-11 place-items-center" onClick={() => setQuantity(line.key, line.quantity - 1)} aria-label="Menge verringern">
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="w-8 text-center text-sm">{line.quantity}</span>
                    <button type="button" className="grid h-11 w-11 place-items-center" onClick={() => setQuantity(line.key, line.quantity + 1)} aria-label="Menge erhöhen">
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="text-right">
                    <PriceTag cents={priced.lineTotalCents} originalCents={originalLineTotal(line)} percent={line.discountPercent} />
                    {line.discountPercent ? <p className="text-xs text-mute">{formatEuro(line.basePriceCents)} / Stück</p> : null}
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>
      <div className="border-t border-ink/10 px-5 py-4" style={onClose ? { paddingBottom: "max(1rem, env(safe-area-inset-bottom))" } : undefined}>
        {savings > 0 ? <p className="mb-2 text-sm text-brand">Ersparnis {formatEuro(savings)}</p> : null}
        {priceNote ? <p className="mb-2 text-sm text-mute">{priceNote}</p> : null}
        <div className="mb-4 flex items-center justify-between">
          <span className="text-sm text-mute">Zwischensumme</span>
          <span className="font-display text-2xl">{formatEuro(subtotal)}</span>
        </div>
        {!orderingEnabled && lines.length > 0 ? (
          <p className="mb-3 text-sm text-mute">Die Bestellung wird aktiv, sobald die API und die Datenbank verbunden sind.</p>
        ) : null}
        <Link
          href="/checkout"
          prefetch
          aria-disabled={lines.length === 0}
          onClick={() => onClose?.()}
          className={`flex min-h-12 items-center justify-center bg-brand px-4 text-center text-sm font-semibold text-white ${lines.length === 0 ? "pointer-events-none opacity-40" : "hover:bg-brand-deep"}`}
        >
          Zur Kasse
        </Link>
      </div>
    </div>
  );
}

export function CartDrawer() {
  const isOpen = useCart((state) => state.isOpen);
  const setOpen = useCart((state) => state.setOpen);
  useEffect(() => {
    if (!isOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [isOpen]);
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-50">
      <button type="button" className="absolute inset-0 bg-ink/40" aria-label="Schließen" onClick={() => setOpen(false)} />
      <div className="absolute inset-y-0 right-0 h-dvh w-full shadow-card sm:max-w-md">
        <CartPanel onClose={() => setOpen(false)} />
      </div>
    </div>
  );
}
