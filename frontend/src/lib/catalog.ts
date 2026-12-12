import { unstable_cache } from "next/cache";
import { publicShopName } from "@/lib/shop-name";
import { isRestaurantOpen, type OpeningHour } from "@pizzablitz/shared";
import type { Category, Product, Restaurant, SiteContent } from "@/types/catalog";
import { CatalogUnavailableError } from "@/lib/catalog-errors";
import { listDeliveryAreas } from "@/server/services/delivery/delivery.service";
import { listCategories, listProducts } from "@/server/services/products/products.service";
import { getRestaurant } from "@/server/services/restaurant/restaurant.service";
import { HttpError } from "@/server/utils/http";

export { CatalogUnavailableError } from "@/lib/catalog-errors";
export { loadLegal } from "@/lib/legal-content";

/** Shared ISR window for storefront SSR — keeps pages out of per-route serverless functions. */
const CATALOG_REVALIDATE_SECONDS = 60;

function withOpen(restaurant: Omit<Restaurant, "open">): Restaurant {
  return {
    ...restaurant,
    open: isRestaurantOpen(new Date(), restaurant.hours as OpeningHour[], restaurant.holidayMode),
  };
}

function mapRestaurant(raw: Awaited<ReturnType<typeof getRestaurant>>): Restaurant {
  const announcement = raw.announcement
    ? {
        slug: raw.announcement.slug,
        title: raw.announcement.title,
        body: raw.announcement.body,
        active: raw.announcement.active,
        phoneOnly: raw.announcement.phoneOnly,
        minimumOrderCents: raw.announcement.minimumOrderCents,
      }
    : null;

  return withOpen({
    publicName: publicShopName(raw.publicName) || raw.publicName,
    tradeName: publicShopName(raw.tradeName) || raw.tradeName,
    legalName: publicShopName(raw.legalName) || raw.legalName,
    ownerName: raw.ownerName,
    street: raw.street,
    postalCode: raw.postalCode,
    city: raw.city,
    phone: raw.phone,
    phoneInternational: raw.phoneInternational,
    fax: raw.fax,
    faxInternational: raw.faxInternational,
    email: raw.email,
    facebookUrl: raw.facebookUrl,
    website: raw.website,
    latitude: raw.latitude,
    longitude: raw.longitude,
    logo: raw.logo,
    yearsClaim: raw.yearsClaim,
    timezone: raw.timezone,
    pickupMinimumCents: raw.pickupMinimumCents,
    holidayMode: raw.holidayMode,
    hours: raw.hours.map((hour) => ({
      id: hour.id,
      day: hour.day,
      label: hour.label,
      opens: hour.opens,
      closes: hour.closes,
    })),
    announcement,
  });
}

async function loadSiteFromDatabase(): Promise<SiteContent> {
  const [restaurantRaw, categoriesRaw, productsRaw] = await Promise.all([
    getRestaurant(),
    listCategories(),
    listProducts({ full: true }),
  ]);

  if (!productsRaw.length) {
    throw new CatalogUnavailableError("Der Produktkatalog ist leer oder noch nicht geladen.");
  }

  const categories: Category[] = categoriesRaw.map((category) => ({
    id: category.id,
    slug: category.slug,
    name: category.name,
    image: category.image,
    sortOrder: category.sortOrder,
    publishedCount: category.publishedCount,
  }));

  // `full: true` returns detail variants (choiceGroups/extras); narrow for TypeScript.
  const products: Product[] = productsRaw.map((product) => {
    const variants = product.variants as Product["variants"];
    return {
      id: product.id,
      sku: product.sku,
      name: product.name,
      description: product.description,
      allergenCodes: product.allergenCodes,
      available: product.available,
      isOffer: product.isOffer,
      image: product.image,
      category: { slug: product.category.slug, name: product.category.name },
      fromPriceCents: product.fromPriceCents,
      originalFromPriceCents: product.originalFromPriceCents,
      discountPercent: product.discountPercent,
      customizable:
        "customizable" in product && typeof product.customizable === "boolean"
          ? product.customizable
          : variants.length > 1 ||
            variants.some((variant) => variant.choiceGroups.length > 0 || variant.extras.length > 0),
      orderingEnabled: true,
      variants: variants.map((variant) => ({
        id: variant.id,
        label: variant.label,
        detail: variant.detail,
        priceCents: variant.priceCents,
        originalPriceCents: variant.originalPriceCents,
        discountPercent: variant.discountPercent,
        includedExtraCount: variant.includedExtraCount,
        choiceGroups: variant.choiceGroups,
        extras: variant.extras.map((extra) => ({
          id: extra.id,
          name: extra.name,
          priceCents: extra.priceCents,
        })),
      })),
    };
  });

  return {
    source: "api",
    restaurant: mapRestaurant(restaurantRaw),
    categories,
    products,
  };
}

const getCachedRestaurant = unstable_cache(
  async () => mapRestaurant(await getRestaurant()),
  ["pb-restaurant"],
  { revalidate: CATALOG_REVALIDATE_SECONDS, tags: ["catalog"] },
);

const getCachedSite = unstable_cache(
  async () => loadSiteFromDatabase(),
  ["pb-site-catalog"],
  { revalidate: CATALOG_REVALIDATE_SECONDS, tags: ["catalog"] },
);

const getCachedAreas = unstable_cache(
  async () => {
    const areas = await listDeliveryAreas();
    return areas.map((area) => ({
      id: area.id,
      postalCode: area.postalCode,
      locality: area.locality,
      minimumOrderCents: area.minimumOrderCents,
      deliveryFeeCents: area.deliveryFeeCents,
    }));
  },
  ["pb-delivery-areas"],
  { revalidate: CATALOG_REVALIDATE_SECONDS, tags: ["catalog"] },
);

function isMissingNextCache(error: unknown) {
  return error instanceof Error && error.message.includes("incrementalCache missing");
}

function logCatalogFailure(operation: string, error: unknown) {
  const message =
    error instanceof Error
      ? error.message.split("\n")[0]!.slice(0, 220).replace(/postgresql:\/\/\S+/gi, "postgresql://***")
      : "unknown";
  console.error(`[catalog] ${operation} failed`, {
    name: error instanceof Error ? error.name : "unknown",
    message,
  });
}

/** Header, footer and checkout only need the restaurant, not the whole menu. */
export async function loadRestaurant(): Promise<Restaurant> {
  try {
    try {
      return await getCachedRestaurant();
    } catch (error) {
      if (isMissingNextCache(error)) return mapRestaurant(await getRestaurant());
      throw error;
    }
  } catch (error) {
    logCatalogFailure("loadRestaurant", error);
    if (error instanceof CatalogUnavailableError) throw error;
    if (error instanceof HttpError) throw new CatalogUnavailableError(error.message);
    const detail = error instanceof Error ? error.message : "Unbekannter Fehler";
    throw new CatalogUnavailableError(`Restaurantdaten konnten nicht geladen werden (${detail}).`);
  }
}

/** SSR catalog: Prisma/Neon only — no Express HTTP and no production file-* fallback. */
export async function loadSite(): Promise<SiteContent> {
  try {
    try {
      return await getCachedSite();
    } catch (error) {
      // Vitest has no Next incremental cache — fall through to direct DB read.
      if (isMissingNextCache(error)) return await loadSiteFromDatabase();
      throw error;
    }
  } catch (error) {
    logCatalogFailure("loadSite", error);
    if (error instanceof CatalogUnavailableError) throw error;
    if (error instanceof HttpError) {
      throw new CatalogUnavailableError(error.message);
    }
    const detail = error instanceof Error ? error.message : "Unbekannter Fehler";
    throw new CatalogUnavailableError(`Speisekarte konnte nicht geladen werden (${detail}).`);
  }
}

export async function loadAreas() {
  try {
    try {
      return await getCachedAreas();
    } catch (error) {
      if (isMissingNextCache(error)) {
        const areas = await listDeliveryAreas();
        return areas.map((area) => ({
          id: area.id,
          postalCode: area.postalCode,
          locality: area.locality,
          minimumOrderCents: area.minimumOrderCents,
          deliveryFeeCents: area.deliveryFeeCents,
        }));
      }
      throw error;
    }
  } catch (error) {
    logCatalogFailure("loadAreas", error);
    if (error instanceof CatalogUnavailableError) throw error;
    const detail = error instanceof Error ? error.message : "Unbekannter Fehler";
    throw new CatalogUnavailableError(`Liefergebiete konnten nicht geladen werden (${detail}).`);
  }
}

