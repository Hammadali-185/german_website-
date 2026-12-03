import Link from "next/link";

const nav = [
  { href: "/", label: "Home" },
  { href: "/menu", label: "Speisekarte" },
  { href: "/offers", label: "Angebote" },
  { href: "/about", label: "Über uns" },
  { href: "/contact", label: "Kontakt" },
];

const legal = [
  { href: "/impressum", label: "Impressum" },
  { href: "/agb", label: "AGB" },
  { href: "/datenschutz", label: "Datenschutz" },
  { href: "/allergene", label: "Allergene & Zusatzstoffe" },
];

/** Header/footer for file-backed pages — no Prisma / DATABASE_URL. */
export function StaticSiteChrome({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="border-b border-ink/10 bg-cream">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <Link href="/" className="font-display text-2xl text-forest">
            Pizza Blitz
          </Link>
          <nav className="hidden flex-wrap items-center gap-4 text-sm text-ink/80 md:flex">
            {nav.map((item) => (
              <Link key={item.href} href={item.href} className="hover:text-forest">
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <footer className="mt-8 border-t-4 border-brand bg-forest text-cream">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:justify-between">
          <div>
            <p className="font-display text-3xl">Pizza Blitz</p>
            <p className="mt-2 text-sm text-cream/70">Östringen</p>
          </div>
          <div className="grid gap-2 text-sm">
            {legal.map((item) => (
              <Link key={item.href} href={item.href} className="py-1 hover:underline">
                {item.label}
              </Link>
            ))}
          </div>
        </div>
      </footer>
    </>
  );
}
