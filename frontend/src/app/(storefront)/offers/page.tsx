import { loadSite } from "@/lib/catalog";
import { PriceTag } from "@/components/products/PriceTag";
import Link from "next/link";

export const metadata = { title: "Angebote" };

export default async function OffersPage() {
  const site = await loadSite();
  const offers = site.products.filter((product) => product.isOffer);
  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <h1 className="font-display text-4xl sm:text-6xl">Angebote</h1>
      <p className="mt-3 max-w-2xl text-mute">Das sind die neun festen Kombi-Angebote der Karte. Die Seite „Special“ des alten Shops meldet derzeit keine zusätzlichen Aktionen.</p>
      <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {offers.map((offer) => (
          <article key={offer.id} className="overflow-hidden rounded-2xl bg-white shadow-card">
            {offer.image ? <img src={offer.image} alt="" className="h-28 w-full object-cover" /> : null}
            <div className="p-4">
              <p className="text-[11px] text-mute">Nr. {offer.sku}</p>
              <h2 className="mt-0.5 font-display text-2xl leading-tight">{offer.name}</h2>
              <p className="mt-2 line-clamp-3 text-sm text-mute">{offer.description}</p>
              <PriceTag cents={offer.fromPriceCents} originalCents={offer.originalFromPriceCents} percent={offer.discountPercent} className="mt-3 font-display text-2xl" />
              <Link href="/menu/angebot" className="mt-3 inline-flex min-h-10 items-center rounded-full bg-brand px-4 text-sm font-semibold text-white">
                Zusammenstellen
              </Link>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
