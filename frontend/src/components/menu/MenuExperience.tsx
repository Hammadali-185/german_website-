"use client";

import { CartPanel } from "@/components/cart/CartPanel";
import { ProductDialog } from "@/components/products/ProductDialog";
import { PriceTag } from "@/components/products/PriceTag";
import { useCart } from "@/store/cart";
import type { Category, Product } from "@/types/catalog";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";

export function MenuExperience({
  products,
  categories,
  initialCategory,
}: {
  products: Product[];
  categories: Category[];
  initialCategory?: string;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(initialCategory ?? "");
  const [selected, setSelected] = useState<Product | null>(null);
  const add = useCart((state) => state.add);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return products.filter((product) => {
      const categoryMatch = !active || product.category.slug === active;
      const text = `${product.name} ${product.description} ${product.sku}`.toLowerCase();
      return categoryMatch && (!needle || text.includes(needle));
    });
  }, [active, products, query]);

  function chooseCategory(slug: string) {
    setActive(slug);
  }

  function quickAdd(product: Product) {
    const variant = product.variants[0];
    if (!variant || product.customizable) {
      setSelected(product);
      return;
    }
    add({
      productId: product.id,
      variantId: variant.id,
      sku: product.sku,
      name: product.name,
      variantLabel: variant.label,
      basePriceCents: variant.priceCents,
      originalBasePriceCents: variant.originalPriceCents ?? variant.priceCents,
      discountPercent: variant.discountPercent ?? 0,
      includedExtraCount: variant.includedExtraCount,
      choices: [],
      extras: [],
      orderingEnabled: product.orderingEnabled !== false && !product.id.startsWith("file-"),
    });
  }

  return (
    <div className="mx-auto grid min-w-0 max-w-7xl gap-5 px-4 py-6 sm:px-6 lg:grid-cols-[11rem_minmax(0,1fr)_17rem] lg:gap-6 lg:py-10 xl:grid-cols-[14rem_minmax(0,1fr)_20rem] xl:gap-10">
      <aside className="min-w-0 lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto">
        <div className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-2 lg:mx-0 lg:grid lg:snap-none lg:gap-1.5 lg:overflow-visible lg:px-0">
          <button type="button" aria-pressed={active === ""} onClick={() => chooseCategory("")} className={`inline-flex min-h-10 shrink-0 snap-start items-center rounded-full px-3.5 text-sm lg:min-h-11 lg:justify-start lg:rounded-xl lg:px-3.5 ${active === "" ? "bg-forest text-cream" : "bg-white shadow-sm"}`}>
            Alle
          </button>
          {categories.map((category) => (
            <button
              type="button"
              key={category.slug}
              aria-pressed={active === category.slug}
              onClick={() => chooseCategory(category.slug)}
              className={`inline-flex min-h-10 shrink-0 snap-start items-center rounded-full px-3.5 text-sm lg:min-h-11 lg:justify-start lg:rounded-xl lg:px-3.5 ${active === category.slug ? "bg-forest text-cream" : "bg-white shadow-sm"}`}
            >
              {category.name}
            </button>
          ))}
        </div>
      </aside>
      <section className="min-w-0">
        <div className="mb-4 flex items-center gap-3 rounded-full border border-ink/10 bg-white px-4 shadow-sm lg:mb-6 lg:rounded-2xl lg:px-5">
          <Search className="h-4 w-4 shrink-0 text-mute" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Gericht oder Nummer suchen" className="h-11 min-w-0 w-full bg-transparent text-base outline-none lg:h-12" />
        </div>
        {filtered.length === 0 ? <p className="rounded-2xl bg-white p-6 text-sm text-mute">Keine Gerichte für diese Auswahl.</p> : null}
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-2 lg:gap-5 xl:grid-cols-3">
          {filtered.map((product) => (
            <article key={product.id} className="group flex min-w-0 flex-col overflow-hidden rounded-2xl bg-white shadow-card transition duration-200 active:scale-[0.99] hover:-translate-y-0.5 lg:rounded-3xl">
              <button type="button" onClick={() => setSelected(product)} className="flex w-full min-w-0 flex-row text-left sm:flex-col">
                {product.image ? (
                  <img
                    src={product.image}
                    alt=""
                    className="h-[4.75rem] w-[5.25rem] shrink-0 object-cover object-center transition duration-500 group-hover:scale-105 sm:aspect-[4/3] sm:h-auto sm:w-full"
                  />
                ) : (
                  <div className="h-[4.75rem] w-[5.25rem] shrink-0 bg-forest/5 sm:aspect-[4/3] sm:h-auto sm:w-full" />
                )}
                <div className="min-w-0 flex-1 p-2.5 sm:p-3 lg:p-4">
                  <p className="text-[11px] text-mute">Nr. {product.sku}</p>
                  <h2 className="mt-0.5 font-display text-base leading-tight sm:text-lg lg:text-xl">{product.name}</h2>
                  <p className="mt-1 line-clamp-2 text-xs leading-5 text-mute sm:line-clamp-2 lg:mt-1.5">{product.description}</p>
                </div>
              </button>
              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-ink/5 px-2.5 py-2.5 sm:px-3 lg:px-4 lg:py-3">
                <PriceTag cents={product.fromPriceCents} originalCents={product.originalFromPriceCents} percent={product.discountPercent} prefix="ab " className="text-sm lg:text-base" />
                <button type="button" onClick={() => quickAdd(product)} disabled={!product.available} className="min-h-9 rounded-full bg-brand px-3.5 text-xs font-semibold text-white transition hover:bg-brand-deep disabled:opacity-40 sm:text-sm lg:min-h-10 lg:px-4">
                  {product.customizable ? "Auswählen" : "Hinzufügen"}
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>
      <aside className="sticky top-24 hidden h-[calc(100vh-7rem)] overflow-hidden rounded-2xl shadow-card lg:block xl:rounded-3xl">
        <CartPanel />
      </aside>
      {selected ? <ProductDialog product={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}
