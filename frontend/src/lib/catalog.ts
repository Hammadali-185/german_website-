import { readFile } from "node:fs/promises";
import path from "node:path";
import { isRestaurantOpen, resolveProductImage, type OpeningHour } from "@pizzablitz/shared";
import type { Category, Product, Restaurant, SiteContent, Variant } from "@/types/catalog";

import { backendOrigin } from "./public-url";

const dataDir = path.join(process.cwd(), "..", "data");

function catalogOrigins() {
  const preferred = backendOrigin();
  return [...new Set([preferred, "http://127.0.0.1:4000", "http://localhost:4000"].filter(Boolean))];
}

async function fetchJson(url: string, signal: AbortSignal) {
  const response = await fetch(url, { cache: "no-store", signal });
  return response;
}

function withResolvedImage<T extends { sku: string; name: string; description?: string; isOffer: boolean; image: string | null; category: { slug: string } }>(product: T): T {
  return {
    ...product,
    image:
      resolveProductImage({
        sku: product.sku,
        name: product.name,
        description: product.description ?? "",
        categorySlug: product.category.slug,
        isOffer: product.isOffer,
        storedImage: product.image,
      }) ?? product.image,
  };
}

async function readJson<T>(name: string): Promise<T> {
  return JSON.parse(await readFile(path.join(dataDir, name), "utf8")) as T;
}

function withOpen(restaurant: Omit<Restaurant, "open">): Restaurant {
  return {
    ...restaurant,
    open: isRestaurantOpen(new Date(), restaurant.hours as OpeningHour[], restaurant.holidayMode),
  };
}

function fromFileProduct(product: {
  sku: string;
  name: string;
  description: string;
  allergenCodes?: string;
  categorySlug: string;
  isOffer: boolean;
  variants: {
    label: string;
    detail: string;
    priceCents: number;
    sourcePriceId: string | null;
    includedExtraCount: number;
    sortOrder: number;
    choiceGroups: { name: string; required: boolean; selectionType: string; options: { label: string; priceCents: number }[] }[];
    sourceProductId?: string;
    extras: { sourceExtraId: string; name: string; priceCents: number }[];
  }[];
}, categories: Category[], productIndex: number): Product {
  const category = categories.find((entry) => entry.slug === product.categorySlug);
  const sourceProductId = product.variants.find((variant) => variant.sourceProductId)?.sourceProductId ?? String(productIndex);
  const variants: Variant[] = product.variants.map((variant, index) => ({
    id: `file-${product.categorySlug}-${product.sku}-${sourceProductId}-${variant.sourcePriceId ?? index}`,
    label: variant.label,
    detail: variant.detail,
    priceCents: variant.priceCents,
    includedExtraCount: variant.includedExtraCount ?? 0,
    choiceGroups: (variant.choiceGroups ?? []).map((group, groupIndex) => ({
      id: `file-${product.sku}-group-${groupIndex}`,
      name: group.name,
      required: group.required,
      selectionType: group.selectionType,
      options: group.options.map((option, optionIndex) => ({
        id: `file-${product.sku}-option-${groupIndex}-${optionIndex}`,
        label: option.label,
        priceCents: option.priceCents,
      })),
    })),
    extras: (variant.extras ?? []).map((extra) => ({
      id: `file-${product.sku}-extra-${extra.sourceExtraId}`,
      name: extra.name,
      priceCents: extra.priceCents,
    })),
  }));
  return {
    id: `file-${product.categorySlug}-${product.sku}-${sourceProductId}`,
    sku: product.sku,
    name: product.name,
    description: product.description,
    allergenCodes: product.allergenCodes ?? "",
    available: true,
    isOffer: product.isOffer,
    image:
      resolveProductImage({
        sku: product.sku,
        name: product.name,
        description: product.description,
        categorySlug: product.categorySlug,
        isOffer: product.isOffer,
      }) ?? category?.image ?? null,
    category: { slug: product.categorySlug, name: category?.name ?? product.categorySlug },
    fromPriceCents: Math.min(...variants.map((variant) => variant.priceCents)),
    customizable: variants.length > 1 || variants.some((variant) => variant.choiceGroups.length > 0 || variant.extras.length > 0),
    orderingEnabled: false,
    variants,
  };
}

async function loadFromFiles(): Promise<SiteContent> {
  const [restaurant, categories, products, hours] = await Promise.all([
    readJson<Omit<Restaurant, "open" | "hours" | "holidayMode"> & { announcement: Restaurant["announcement"] }>("restaurant.json"),
    readJson<Category[]>("categories.json"),
    readJson<Parameters<typeof fromFileProduct>[0][]>("products.json"),
    readJson<Restaurant["hours"]>("opening-hours.json"),
  ]);
  return {
    source: "file",
    restaurant: withOpen({ ...restaurant, holidayMode: false, hours, email: restaurant.email ?? null }),
    categories,
    products: products.map((product, index) => fromFileProduct(product, categories, index)),
  };
}

async function loadSiteFromOrigin(origin: string): Promise<SiteContent | null> {
  const signal = AbortSignal.timeout(12_000);
  const [restaurantRes, categoryRes, productRes] = await Promise.all([
    fetchJson(`${origin}/api/restaurant`, signal),
    fetchJson(`${origin}/api/categories`, signal),
    fetchJson(`${origin}/api/products?full=true`, signal),
  ]);
  if (!restaurantRes.ok || !categoryRes.ok || !productRes.ok) return null;
  const restaurant = await restaurantRes.json();
  const categories = (await categoryRes.json()) as Category[];
  const products = (await productRes.json()) as Product[];
  return {
    source: "api",
    restaurant: withOpen(restaurant),
    categories,
    // API catalog rows always carry database IDs; never leave orderingEnabled undefined.
    products: products.map((product) => ({
      ...withResolvedImage(product),
      orderingEnabled: true,
      id: product.id,
      variants: product.variants,
    })),
  };
}

export async function loadSite(): Promise<SiteContent> {
  for (const origin of catalogOrigins()) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const site = await loadSiteFromOrigin(origin);
        if (site?.products.length) return site;
      } catch {
        // Try the next origin/attempt; file fallback stays last resort only.
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  return loadFromFiles();
}

export async function loadAreas() {
  for (const origin of catalogOrigins()) {
    try {
      const response = await fetchJson(`${origin}/api/delivery/areas`, AbortSignal.timeout(8_000));
      if (response.ok) {
        return (await response.json()) as {
          id: string;
          postalCode: string;
          locality: string;
          minimumOrderCents: number;
          deliveryFeeCents: number | null;
        }[];
      }
    } catch {
      // Try the next origin.
    }
  }
  const areas = await readJson<{ postalCode: string; locality: string; externalId: string; minimumOrderCents: number; deliveryFeeCents: number | null }[]>("delivery-areas.json");
  return areas.map((area) => ({ ...area, id: area.externalId }));
}

function cleanLegal(heading: string, content: string) {
  const withoutFooter = content.split(/Mein Konto/i)[0] ?? content;
  const first = withoutFooter.indexOf(heading);
  const second = first >= 0 ? withoutFooter.indexOf(heading, first + heading.length) : -1;
  return (second >= 0 ? withoutFooter.slice(second) : first >= 0 ? withoutFooter.slice(first) : withoutFooter).trim();
}

export async function loadLegal(page: "impressum" | "agb" | "datenschutz" | "allergene") {
  for (const origin of catalogOrigins()) {
    try {
      const response = await fetchJson(`${origin}/api/legal/${page}`, AbortSignal.timeout(8_000));
      if (response.ok) return (await response.json()) as { heading: string; content: string; sourceUrl: string };
    } catch {
      // Try the next origin.
    }
  }
  const legal = await readJson<Record<string, { heading: string; content: string; sourceUrl: string }>>("legal-information.json");
  const entry = legal[page];
  return { ...entry, content: cleanLegal(entry.heading, entry.content) };
}
