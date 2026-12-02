import { api } from "@/lib/api";
import { cartLineKey } from "@pizzablitz/shared";
import type { CartLine } from "@/store/cart";
import type { Product } from "@/types/catalog";

function isFileId(id: string) {
  return id.startsWith("file-");
}

export function lineNeedsCatalogSync(line: CartLine) {
  return !line.orderingEnabled || isFileId(line.productId) || isFileId(line.variantId);
}

function remapLine(line: CartLine, products: Product[]): CartLine | null {
  const product = products.find((entry) => entry.sku === line.sku && entry.orderingEnabled);
  if (!product) return null;
  const variant =
    product.variants.find((entry) => entry.label === line.variantLabel && entry.priceCents === line.basePriceCents) ??
    product.variants.find((entry) => entry.label === line.variantLabel) ??
    product.variants.find((entry) => entry.priceCents === line.basePriceCents) ??
    product.variants[0];
  if (!variant) return null;

  const choices = [];
  for (const choice of line.choices) {
    let matched: { id: string; group: string; label: string; priceCents: number } | null = null;
    for (const group of variant.choiceGroups) {
      const option = group.options.find((entry) => entry.label === choice.label);
      if (option) {
        matched = { id: option.id, group: group.name, label: option.label, priceCents: option.priceCents };
        break;
      }
    }
    if (!matched) return null;
    choices.push(matched);
  }

  const extras = [];
  for (const extra of line.extras) {
    const matched = variant.extras.find((entry) => entry.name === extra.name);
    if (!matched) return null;
    extras.push({
      id: matched.id,
      name: matched.name,
      priceCents: matched.priceCents,
      countsTowardIncluded: extra.countsTowardIncluded,
    });
  }

  const next = {
    ...line,
    productId: product.id,
    variantId: variant.id,
    name: product.name,
    variantLabel: variant.label,
    basePriceCents: variant.priceCents,
    includedExtraCount: variant.includedExtraCount,
    choices,
    extras,
    orderingEnabled: true,
  };
  return {
    ...next,
    key: cartLineKey({
      productId: next.productId,
      variantId: next.variantId,
      choiceIds: next.choices.map((choice) => choice.id),
      extraIds: next.extras.map((extra) => extra.id),
    }),
  };
}

/** Rebuild persisted file-catalog cart lines against the live API catalog. */
export async function syncCartLinesWithApi(lines: CartLine[]): Promise<CartLine[]> {
  if (!lines.length || !lines.some(lineNeedsCatalogSync)) return lines;
  const products = await api<Product[]>("/api/products?full=true");
  const merged = new Map<string, CartLine>();

  for (const line of lines) {
    const synced = lineNeedsCatalogSync(line) ? remapLine(line, products) : { ...line, orderingEnabled: true };
    if (!synced) {
      // Keep the original line so checkout protection still blocks unsafe IDs.
      merged.set(line.key, line);
      continue;
    }
    const existing = merged.get(synced.key);
    if (existing) {
      merged.set(synced.key, { ...existing, quantity: existing.quantity + synced.quantity, orderingEnabled: true });
    } else {
      merged.set(synced.key, synced);
    }
  }

  return [...merged.values()];
}
