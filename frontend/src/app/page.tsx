import { DeliveryChecker } from "@/components/delivery/DeliveryChecker";
import { HomeHero } from "@/components/home/HomeHero";
import { Reveal } from "@/components/motion/Reveal";
import { loadAreas, loadSite } from "@/lib/catalog";
import { formatEuro } from "@/lib/format";
import Link from "next/link";

export default async function HomePage() {
  const [site, areas] = await Promise.all([loadSite(), loadAreas()]);
  const showcaseSlugs = ["pizzen", "burger-und-fast-food", "pasta", "Salate", "indisches", "dessert"];
  const showcase = showcaseSlugs
    .map((slug) => site.products.find((product) => product.category.slug === slug && product.available))
    .filter((product): product is NonNullable<typeof product> => Boolean(product))
    .slice(0, 3);
  const offers = site.products.filter((product) => product.isOffer).slice(0, 3);

  return (
    <div className="relative">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[100svh] overflow-hidden">
        <img src="/images/original/pizzen.jpg" alt="" className="h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-b from-paper/35 via-paper/80 to-paper" />
      </div>
      <div className="relative">
        <HomeHero open={site.restaurant.open} />

        <Reveal className="mx-auto mt-10 min-w-0 max-w-7xl px-4 sm:px-6 lg:mt-16">
          <div className="mb-4 flex items-end justify-between gap-3 lg:mb-6">
            <div>
              <p className="text-xs uppercase tracking-[0.2em] text-brand">Entdecken</p>
              <h2 className="mt-1 font-display text-3xl sm:text-4xl lg:text-5xl">Kategorien</h2>
            </div>
            <Link href="/menu" className="shrink-0 py-2 text-sm font-medium text-brand lg:text-base">
              Zur Speisekarte
            </Link>
          </div>
          {/* Phone/tablet: keep the scrolling rail and existing tile sizes. */}
          <div className="category-rail -mx-4 overflow-hidden pb-3 lg:hidden">
            <div className="category-rail-track flex w-max gap-3">
              {[0, 1].map((copy) => (
                <div key={copy} className="flex gap-3" aria-hidden={copy === 1 ? true : undefined}>
                  {site.categories.map((category) => (
                    <Link
                      key={`${category.slug}-${copy}`}
                      href={`/menu/${category.slug}`}
                      tabIndex={copy === 1 ? -1 : undefined}
                      className="group relative h-36 w-32 shrink-0 overflow-hidden rounded-2xl bg-forest shadow-card sm:h-44 sm:w-40"
                    >
                      {category.image ? (
                        <img src={category.image} alt="" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
                      ) : null}
                      <span className="absolute inset-0 bg-gradient-to-t from-forest via-forest/20 to-transparent" />
                      <span className="absolute inset-x-0 bottom-0 p-3 font-display text-base leading-tight text-cream [overflow-wrap:normal] sm:text-lg">
                        {category.name}
                      </span>
                    </Link>
                  ))}
                </div>
              ))}
            </div>
          </div>
          {/* Desktop/laptop: static grid with larger tiles. */}
          <div className="hidden gap-4 lg:grid lg:grid-cols-4 xl:grid-cols-6">
            {site.categories.map((category) => (
              <Link
                key={category.slug}
                href={`/menu/${category.slug}`}
                className="group relative aspect-[4/5] overflow-hidden rounded-3xl bg-forest shadow-card"
              >
                {category.image ? (
                  <img src={category.image} alt="" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
                ) : null}
                <span className="absolute inset-0 bg-gradient-to-t from-forest via-forest/25 to-transparent" />
                <span className="absolute inset-x-0 bottom-0 p-4 font-display text-xl leading-tight text-cream">
                  {category.name}
                </span>
              </Link>
            ))}
          </div>
        </Reveal>

        <section className="mx-auto mt-14 max-w-7xl px-4 sm:px-6 lg:mt-20">
          <Reveal>
            <p className="text-xs uppercase tracking-[0.2em] text-brand">Einblick</p>
            <h2 className="mt-2 font-display text-3xl sm:text-4xl lg:text-5xl">Aus der Speisekarte</h2>
            <p className="mt-2 max-w-xl text-sm text-mute lg:max-w-2xl lg:text-base">
              Eine kleine Auswahl. Die vollständige Karte mit allen Gerichten finden Sie unter Speisekarte.
            </p>
          </Reveal>
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:mt-8 lg:grid-cols-3 lg:gap-5">
            {showcase.map((product, index) => (
              <Reveal key={product.id} delay={index * 0.06}>
                <Link
                  href={`/menu/${product.category.slug}`}
                  className="group flex h-full overflow-hidden rounded-2xl bg-white shadow-card transition duration-300 active:scale-[0.99] hover:-translate-y-0.5 sm:block lg:rounded-3xl"
                >
                  {product.image ? (
                    <img
                      src={product.image}
                      alt=""
                      className="h-24 w-28 shrink-0 object-cover transition duration-500 group-hover:scale-105 sm:h-28 sm:w-full lg:h-52 xl:h-56"
                    />
                  ) : null}
                  <div className="min-w-0 flex-1 p-3 sm:p-4 lg:p-5">
                    <p className="text-[11px] text-mute">Nr. {product.sku}</p>
                    <h3 className="mt-0.5 font-display text-xl leading-tight sm:text-2xl lg:text-3xl">{product.name}</h3>
                    <p className="mt-1 line-clamp-2 text-xs text-mute sm:text-sm lg:mt-2 lg:line-clamp-3 lg:text-base">{product.description}</p>
                    <p className="mt-3 text-sm font-medium text-brand lg:mt-4 lg:text-base">ab {formatEuro(product.fromPriceCents)}</p>
                  </div>
                </Link>
              </Reveal>
            ))}
          </div>
          <div className="mt-5 lg:mt-8">
            <Link href="/menu" className="inline-flex min-h-11 items-center rounded-full bg-brand px-5 text-sm font-semibold text-white transition hover:bg-brand-deep lg:min-h-12 lg:px-6 lg:text-base">
              Alle Gerichte ansehen
            </Link>
          </div>
        </section>

        <section className="mx-auto mt-14 max-w-7xl px-4 sm:px-6 lg:mt-20">
          <Reveal>
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-[0.2em] text-brand">Kombi</p>
                <h2 className="mt-2 font-display text-3xl sm:text-4xl lg:text-5xl">Angebote</h2>
              </div>
              <Link href="/offers" className="shrink-0 py-2 text-sm font-medium text-brand lg:text-base">
                Alle Angebote
              </Link>
            </div>
          </Reveal>
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:mt-8 lg:grid-cols-3 lg:gap-5">
            {offers.map((offer, index) => (
              <Reveal key={offer.id} delay={index * 0.05}>
                <article className="flex h-full overflow-hidden rounded-2xl bg-forest text-cream shadow-card sm:block lg:rounded-3xl">
                  <img
                    src={offer.image ?? "/images/original/angebot.jpg"}
                    alt=""
                    className="h-24 w-28 shrink-0 bg-brand-deep object-cover sm:h-28 sm:w-full lg:h-48 xl:h-52"
                  />
                  <div className="flex min-w-0 flex-1 flex-col p-3 sm:p-3.5 lg:p-5">
                    <p className="text-[11px] text-cream/55">Nr. {offer.sku}</p>
                    <h3 className="mt-0.5 font-display text-lg leading-tight sm:text-xl lg:text-2xl">{offer.name}</h3>
                    <p className="mt-1 line-clamp-2 text-xs leading-5 text-cream/75 lg:mt-2 lg:line-clamp-3 lg:text-sm">{offer.description}</p>
                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3 lg:pt-5">
                      <p className="text-sm font-medium text-white lg:text-base">{formatEuro(offer.fromPriceCents)}</p>
                      <Link
                        href="/offers"
                        className="inline-flex min-h-9 items-center justify-center rounded-full bg-brand px-3.5 text-xs font-semibold text-white transition hover:bg-brand-deep sm:text-sm lg:min-h-10 lg:px-4"
                      >
                        Bestellen
                      </Link>
                    </div>
                  </div>
                </article>
              </Reveal>
            ))}
          </div>
        </section>

        <Reveal className="mx-auto mt-14 max-w-7xl px-4 sm:px-6 lg:mt-20">
          <div className="grid gap-8 rounded-[1.75rem] bg-forest px-5 py-8 text-cream sm:px-8 lg:grid-cols-2 lg:items-center lg:gap-12 lg:px-12 lg:py-12 xl:rounded-[2rem]">
            <div>
              <p className="text-xs uppercase tracking-[0.22em] text-brand">{site.restaurant.yearsClaim}</p>
              <h2 className="mt-3 font-display text-4xl sm:text-5xl lg:text-6xl">Toni&apos;s Pizzablitz Östringen</h2>
              <p className="mt-4 text-cream/75 lg:mt-5 lg:max-w-xl lg:text-lg lg:leading-8">
                {site.restaurant.legalName}, Inhaber {site.restaurant.ownerName}. {site.restaurant.street}, {site.restaurant.postalCode} {site.restaurant.city}. Telefon {site.restaurant.phone}.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 lg:gap-4">
              <div className="rounded-2xl bg-white/10 p-4 sm:p-5 lg:p-6">
                <p className="text-xs text-cream/60">Gerichte</p>
                <p className="font-display text-3xl leading-none sm:text-4xl lg:text-5xl">{site.products.length}</p>
              </div>
              <div className="rounded-2xl bg-white/10 p-4 sm:p-5 lg:p-6">
                <p className="text-xs text-cream/60">Kategorien</p>
                <p className="font-display text-3xl leading-none sm:text-4xl lg:text-5xl">{site.categories.length}</p>
              </div>
              <div className="rounded-2xl bg-white/10 p-4 sm:p-5 lg:p-6">
                <p className="text-xs text-cream/60">Liefergebiete</p>
                <p className="font-display text-3xl leading-none sm:text-4xl lg:text-5xl">{areas.length}</p>
              </div>
              <div className="rounded-2xl bg-white/10 p-4 sm:p-5 lg:p-6">
                <p className="text-xs text-cream/60">Abholung</p>
                <p className="font-display text-2xl leading-none sm:text-3xl lg:text-4xl">Östringen</p>
              </div>
            </div>
          </div>
        </Reveal>

        <section className="mx-auto mt-14 grid max-w-7xl gap-6 px-4 pb-16 sm:px-6 lg:mt-20 lg:grid-cols-2 lg:gap-10 lg:pb-24 lg:items-start">
          <div className="lg:pt-2">
            <h2 className="font-display text-3xl sm:text-4xl lg:text-5xl">Liefern oder abholen</h2>
            <p className="mt-3 text-mute lg:mt-4 lg:max-w-md lg:text-base lg:leading-7">
              Die Lieferung gilt im Umkreis von 20 km und nur in den veröffentlichten Orten. Eine Liefergebühr wird nur berechnet, wenn sie hinterlegt ist.
            </p>
          </div>
          <DeliveryChecker areas={areas} shop={site.restaurant} />
        </section>
      </div>
    </div>
  );
}
