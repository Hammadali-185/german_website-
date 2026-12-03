import { unstable_cache } from "next/cache";
import { isRestaurantOpen, type OpeningHour } from "@pizzablitz/shared";
import type { Category, Product, Restaurant, SiteContent } from "@/types/catalog";
import { listDeliveryAreas } from "@/server/services/delivery/delivery.service";
import { listCategories, listProducts } from "@/server/services/products/products.service";
import { getLegal, getRestaurant } from "@/server/services/restaurant/restaurant.service";
import { HttpError } from "@/server/utils/http";

/** Shared ISR window for storefront SSR — keeps pages out of per-route serverless functions. */
const CATALOG_REVALIDATE_SECONDS = 60;

export class CatalogUnavailableError extends Error {
  readonly code = "CATALOG_UNAVAILABLE";

  constructor(message = "Speisekarte und Restaurantdaten sind derzeit nicht verfügbar.") {
    super(message);
    this.name = "CatalogUnavailableError";
  }
}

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
    publicName: raw.publicName,
    tradeName: raw.tradeName,
    legalName: raw.legalName,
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

const getCachedLegal = unstable_cache(
  async (page: "impressum" | "agb" | "datenschutz" | "allergene") => getLegal(page),
  ["pb-legal-page"],
  { revalidate: CATALOG_REVALIDATE_SECONDS, tags: ["catalog"] },
);

function isMissingNextCache(error: unknown) {
  return error instanceof Error && error.message.includes("incrementalCache missing");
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
    if (error instanceof CatalogUnavailableError) throw error;
    const detail = error instanceof Error ? error.message : "Unbekannter Fehler";
    throw new CatalogUnavailableError(`Liefergebiete konnten nicht geladen werden (${detail}).`);
  }
}

export async function loadLegal(page: "impressum" | "agb" | "datenschutz" | "allergene") {
  try {
    try {
      return await getCachedLegal(page);
    } catch (error) {
      if (isMissingNextCache(error)) return await getLegal(page);
      throw error;
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const detail = error instanceof Error ? error.message : "Unbekannter Fehler";
    throw new CatalogUnavailableError(`Rechtstext konnte nicht geladen werden (${detail}).`);
  }
}
