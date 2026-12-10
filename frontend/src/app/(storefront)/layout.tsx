import { connection } from "next/server";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { RouteFade } from "@/components/motion/RouteFade";
import { loadRestaurant } from "@/lib/catalog";

/**
 * Catalog chrome needs Neon/Prisma. `connection()` opts out of static prerender so
 * Vercel builds do not require a live DB; data loads at request time instead.
 */
export default async function StorefrontLayout({ children }: { children: React.ReactNode }) {
  await connection();
  const restaurant = await loadRestaurant();
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    name: restaurant.tradeName,
    telephone: restaurant.phoneInternational,
    address: {
      "@type": "PostalAddress",
      streetAddress: restaurant.street,
      postalCode: restaurant.postalCode,
      addressLocality: restaurant.city,
      addressCountry: "DE",
    },
    geo: {
      "@type": "GeoCoordinates",
      latitude: restaurant.latitude,
      longitude: restaurant.longitude,
    },
    servesCuisine: ["Pizza", "Italienisch", "Burger"],
    url: restaurant.website,
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <SiteHeader restaurant={restaurant} />
      <main>
        <RouteFade>{children}</RouteFade>
      </main>
      <SiteFooter restaurant={restaurant} />
    </>
  );
}
