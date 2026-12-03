"use client";

import { motion, useReducedMotion } from "framer-motion";
import Link from "next/link";
import { useLayoutEffect, useState } from "react";

export function HomeHero({ open }: { open: boolean }) {
  const reduce = useReducedMotion();
  const [play, setPlay] = useState(false);

  useLayoutEffect(() => {
    if (reduce === null) return;
    if (reduce || sessionStorage.getItem("pb-intro") === "1") {
      setPlay(true);
      return;
    }
    const start = () => setPlay(true);
    window.addEventListener("pb-intro-open", start);
    return () => window.removeEventListener("pb-intro-open", start);
  }, [reduce]);

  const rise = (delay: number) =>
    reduce
      ? {}
      : {
          initial: { opacity: 0, y: 22 },
          animate: play ? { opacity: 1, y: 0 } : { opacity: 0, y: 22 },
          transition: { delay, duration: 0.32, ease: [0.22, 1, 0.36, 1] as const },
        };

  return (
    <section className="mx-auto grid max-w-7xl items-end gap-8 px-4 pb-8 pt-8 sm:px-6 lg:grid-cols-12 lg:gap-12 lg:pb-14 lg:pt-20 xl:gap-16">
      <div className="lg:col-span-6 lg:pb-10 xl:col-span-5">
        <motion.p {...rise(0.02)} className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-xs uppercase tracking-[0.14em] text-brand shadow-sm sm:tracking-[0.22em]">
          <span className="h-1.5 w-1.5 rounded-full bg-brand" />
          Good food. Great moments. Always fresh.
        </motion.p>
        <motion.h1 {...rise(0.06)} className="mt-5 font-display text-[clamp(2.8rem,12vw,6.4rem)] leading-[0.88] lg:text-[clamp(3.4rem,5.6vw,5.8rem)]">
          Frisch aus
          <br />
          dem Ofen.
          <br />
          <span className="text-brand">Direkt zu dir.</span>
        </motion.h1>
        <motion.div {...rise(0.08)}>
          <Link href="/menu" className="mt-4 inline-flex min-h-11 items-center text-lg font-semibold text-brand underline underline-offset-4">
            Menü
          </Link>
        </motion.div>
        <motion.div {...rise(0.1)} className="mt-4 max-w-2xl space-y-3 text-base leading-relaxed text-mute lg:max-w-xl lg:text-[1.05rem] lg:leading-7">
          <p>
            Pizza Blitz Östringen Heimservice. Frisch – heiß und lecker. Wir bieten dir das Beste aus unserer Küche.
            Probiere noch heute Pizza &amp; Pasta, Burger, Indisch. Eine Online-Bestellung ist mit wenigen Klicks getan
            – entdecken Sie selbst, wie einfach es ist! Genießen Sie unsere abwechslungsreiche Küche! Sie können Pizza,
            Pasta, Auflauf, Salate, Fleischgerichte, Beilagen, Snacks, Extras, Dessert und Drinks online bestellen.
          </p>
          <p>10% Rabatt für alle Kunden die über unseren Onlineshop bestellen</p>
          <p>Gratis-Artikel: Bei Anruf Mindestbestellwert Ab 35€</p>
          <p>
            Tel.{" "}
            <a href="tel:0725326560" className="font-semibold text-ink">
              0725326560
            </a>{" "}
            (Bekommen Sie Als Gratis einen Spaghetti Eis oder Cola 1L nach wahl)
          </p>
          <p>All unsere Gerichte können Sie auch bei uns liefern lassen oder Selbstabholen!</p>
          <p>Wir freuen uns auf Ihre Bestellung</p>
        </motion.div>
        <motion.div {...rise(0.14)} className="mt-8 flex flex-wrap gap-3">
          <Link href="/menu" className="inline-flex min-h-12 items-center rounded-full bg-brand px-6 text-sm font-semibold text-white shadow-card transition hover:bg-brand-deep lg:min-h-14 lg:px-7 lg:text-base">
            Jetzt bestellen
          </Link>
          <Link href="/menu" className="inline-flex min-h-12 items-center rounded-full border border-ink/10 bg-white px-6 text-sm font-semibold shadow-sm transition hover:-translate-y-0.5 lg:min-h-14 lg:px-7 lg:text-base">
            Speisekarte entdecken
          </Link>
        </motion.div>
      </div>
      <motion.div
        className="relative lg:col-span-6 xl:col-span-7"
        initial={reduce ? false : { opacity: 0, scale: 1.05 }}
        animate={reduce || play ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 1.05 }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="absolute -left-3 top-8 hidden h-[78%] w-16 rounded-full bg-brand lg:block xl:w-20" />
        <img
          src="/images/original/pizzen.jpg"
          alt="Veröffentlichtes Kategoriebild der Pizzen von Pizza Blitz."
          className="aspect-[4/3] w-full rounded-3xl object-cover shadow-card lg:aspect-[5/4] lg:min-h-[28rem] xl:min-h-[32rem]"
        />
        <motion.div
          className="absolute bottom-3 left-3 rounded-2xl bg-forest px-4 py-3 text-cream shadow-card sm:bottom-5 sm:left-6 sm:px-5 sm:py-4 lg:bottom-7 lg:left-8 lg:px-6 lg:py-5"
          animate={reduce || !play ? undefined : { y: [0, -6, 0] }}
          transition={reduce ? undefined : { delay: 1.1, duration: 4.5, repeat: Infinity, ease: "easeInOut" }}
        >
          <p className="text-xs uppercase tracking-[0.18em] text-cream/60">{open ? "Geöffnet" : "Geschlossen"}</p>
          <p className="font-display text-2xl lg:text-3xl">Abholung & Lieferung</p>
        </motion.div>
      </motion.div>
    </section>
  );
}
