"use client";

import { useCart } from "@/store/cart";

/** Safe on SSR: never touch browser storage or assume persist API exists. */
export function cartPersistHasHydrated() {
  if (typeof window === "undefined") return false;
  const api = useCart.persist;
  if (!api || typeof api.hasHydrated !== "function") return false;
  return api.hasHydrated();
}

/** Subscribe to persist hydration; no-op on the server. */
export function onCartPersistHydration(callback: () => void) {
  if (typeof window === "undefined") return () => undefined;
  const api = useCart.persist;
  if (!api || typeof api.onFinishHydration !== "function") {
    callback();
    return () => undefined;
  }
  if (api.hasHydrated()) {
    callback();
    return () => undefined;
  }
  return api.onFinishHydration(callback);
}
