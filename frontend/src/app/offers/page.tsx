import { loadSite } from "@/lib/catalog";
import { formatEuro } from "@/lib/format";
import Link from "next/link";

export const metadata = { title: "Angebote" };

export default async function OffersPage() {
  const site = await loadSite();
  const offers = site.products.filter((product) => product.isOffer);
  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:max-w-7xl lg:py-16">
      <h1 className="font-display text-4xl sm:text-6xl lg:text-7xl">Angebote</h1>
      <p className="mt-3 max-w-2xl text-mute lg:mt-4 lg:max-w-3xl lg:text-base lg:leading-7">Das sind die neun festen Kombi-Angebote der Karte. Die Seite „Special“ des alten Shops meldet derzeit keine zusätzlichen Aktionen.</p>
      <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:mt-10 lg:grid-cols-3 lg:gap-5">
        {offers.map((offer) => (
          <article key={offer.id} className="overflow-hidden rounded-2xl bg-white shadow-card lg:rounded-3xl">
            {offer.image ? <img src={offer.image} alt="" className="h-28 w-full object-cover lg:h-52 xl:h-56" /> : null}
            <div className="p-4 lg:p-5">
              <p className="text-[11px] text-mute">Nr. {offer.sku}</p>
              <h2 className="mt-0.5 font-display text-2xl leading-tight lg:text-3xl">{offer.name}</h2>
              <p className="mt-2 line-clamp-3 text-sm text-mute lg:mt-3 lg:text-base">{offer.description}</p>
              <p className="mt-3 font-display text-2xl lg:mt-4 lg:text-3xl">{formatEuro(offer.fromPriceCents)}</p>
              <Link href="/menu/angebot" className="mt-3 inline-flex min-h-10 items-center rounded-full bg-brand px-4 text-sm font-semibold text-white lg:mt-4 lg:min-h-11 lg:px-5 lg:text-base">
                Zusammenstellen
              </Link>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
