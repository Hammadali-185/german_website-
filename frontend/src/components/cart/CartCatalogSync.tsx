"use client";

import { lineNeedsCatalogSync, syncCartLinesWithApi } from "@/lib/cart-sync";
import { useCart } from "@/store/cart";
import { useEffect, useRef, useState } from "react";

/** When the API is back, rewrite persisted file-catalog cart rows to database IDs. */
export function CartCatalogSync() {
  const lines = useCart((state) => state.lines);
  const replaceLines = useCart((state) => state.replaceLines);
  const [ready, setReady] = useState(() => useCart.persist.hasHydrated());
  const syncing = useRef(false);

  useEffect(() => {
    setReady(useCart.persist.hasHydrated());
    return useCart.persist.onFinishHydration(() => setReady(true));
  }, []);

  useEffect(() => {
    if (!ready || syncing.current || !lines.some(lineNeedsCatalogSync)) return;
    syncing.current = true;
    const snapshot = lines;
    void syncCartLinesWithApi(snapshot)
      .then((next) => {
        const changed =
          next.length !== snapshot.length ||
          next.some((line, index) => {
            const previous = snapshot[index];
            return (
              !previous ||
              previous.key !== line.key ||
              previous.productId !== line.productId ||
              previous.variantId !== line.variantId ||
              previous.orderingEnabled !== line.orderingEnabled
            );
          });
        if (changed) replaceLines(next);
      })
      .catch(() => {
        // Keep checkout protection if the catalog cannot be loaded yet.
      })
      .finally(() => {
        syncing.current = false;
      });
  }, [lines, ready, replaceLines]);

  return null;
}
