"use client";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const catalog = error.name === "CatalogUnavailableError" || /Speisekarte|Liefergebiete|Restaurantdaten|Rechtstext/i.test(error.message);

  return (
    <main className="mx-auto flex min-h-[50vh] max-w-xl flex-col justify-center gap-4 px-4 py-16">
      <h1 className="font-display text-3xl text-ink">{catalog ? "Daten nicht verfügbar" : "Etwas ist schiefgelaufen"}</h1>
      <p className="text-mute">
        {catalog
          ? error.message || "Speisekarte und Restaurantdaten sind derzeit nicht verfügbar. Bitte versuchen Sie es später erneut."
          : "Die Seite konnte nicht geladen werden."}
      </p>
      <button type="button" onClick={reset} className="self-start rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white">
        Erneut versuchen
      </button>
    </main>
  );
}
