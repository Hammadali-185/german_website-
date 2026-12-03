import { connection } from "next/server";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { RouteFade } from "@/components/motion/RouteFade";
import { loadSite } from "@/lib/catalog";

/**
 * Catalog chrome needs Neon/Prisma. `connection()` opts out of static prerender so
 * Vercel builds do not require a live DB; data loads at request time instead.
 */
export default async function StorefrontLayout({ children }: { children: React.ReactNode }) {
  await connection();
  const site = await loadSite();
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    name: site.restaurant.tradeName,
    telephone: site.restaurant.phoneInternational,
    address: {
      "@type": "PostalAddress",
      streetAddress: site.restaurant.street,
      postalCode: site.restaurant.postalCode,
      addressLocality: site.restaurant.city,
      addressCountry: "DE",
    },
    geo: {
      "@type": "GeoCoordinates",
      latitude: site.restaurant.latitude,
      longitude: site.restaurant.longitude,
    },
    servesCuisine: ["Pizza", "Italienisch", "Burger"],
    url: site.restaurant.website,
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <SiteHeader restaurant={site.restaurant} />
      <main>
        <RouteFade>{children}</RouteFade>
      </main>
      <SiteFooter restaurant={site.restaurant} />
    </>
  );
}
