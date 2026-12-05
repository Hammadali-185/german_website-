"use client";

import { cartLineKey, extraCountsTowardIncluded, priceLine } from "@pizzablitz/shared";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type CartChoice = { id: string; group: string; label: string; priceCents: number };
export type CartExtra = { id: string; name: string; priceCents: number; countsTowardIncluded?: boolean };

export type CartLine = {
  key: string;
  productId: string;
  variantId: string;
  sku: string;
  name: string;
  variantLabel: string;
  quantity: number;
  basePriceCents: number;
  originalBasePriceCents?: number;
  discountPercent?: number;
  includedExtraCount: number;
  choices: CartChoice[];
  extras: CartExtra[];
  orderingEnabled: boolean;
};

type Draft = Omit<CartLine, "key" | "quantity"> & { quantity?: number };

type CartState = {
  lines: CartLine[];
  isOpen: boolean;
  add: (line: Draft) => void;
  setQuantity: (key: string, quantity: number) => void;
  remove: (key: string) => void;
  clear: () => void;
  replaceLines: (lines: CartLine[]) => void;
  setOpen: (open: boolean) => void;
};

function canOrderProduct(productId: string, orderingEnabled: boolean | undefined) {
  if (productId.startsWith("file-")) return false;
  if (orderingEnabled === false) return false;
  return true;
}

export const useCart = create<CartState>()(
  persist(
    (set, get) => ({
      lines: [],
      isOpen: false,
      setOpen: (isOpen) => set({ isOpen }),
      add: (line) => {
        const orderingEnabled = canOrderProduct(line.productId, line.orderingEnabled);
        const key = cartLineKey({
          productId: line.productId,
          variantId: line.variantId,
          choiceIds: line.choices.map((choice) => choice.id),
          extraIds: line.extras.map((extra) => extra.id),
        });
        const existing = get().lines.find((item) => item.key === key);
        const quantity = line.quantity ?? 1;
        if (existing) {
          set({
            isOpen: true,
            lines: get().lines.map((item) =>
              item.key === key
                ? { ...item, quantity: item.quantity + quantity, orderingEnabled: item.orderingEnabled || orderingEnabled }
                : item,
            ),
          });
          return;
        }
        set({ isOpen: true, lines: [...get().lines, { ...line, key, quantity, orderingEnabled }] });
      },
      setQuantity: (key, quantity) =>
        set({
          lines:
            quantity < 1
              ? get().lines.filter((line) => line.key !== key)
              : get().lines.map((line) => (line.key === key ? { ...line, quantity } : line)),
        }),
      remove: (key) => set({ lines: get().lines.filter((line) => line.key !== key) }),
      clear: () => set({ lines: [] }),
      replaceLines: (lines) => set({ lines }),
    }),
    { name: "pizzablitz-cart", partialize: (state) => ({ lines: state.lines }) },
  ),
);

export function priceCartLine(line: CartLine) {
  return priceLine({
    basePriceCents: line.basePriceCents,
    choices: line.choices,
    extras: line.extras.map((extra) => ({
      priceCents: extra.priceCents,
      countsTowardIncluded: extra.countsTowardIncluded ?? extraCountsTowardIncluded(extra.name),
    })),
    includedExtraCount: line.includedExtraCount,
    quantity: line.quantity,
  });
}

export function useCartCount() {
  return useCart((state) => state.lines.reduce((sum, line) => sum + line.quantity, 0));
}
