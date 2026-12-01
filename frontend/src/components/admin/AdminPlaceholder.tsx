"use client";

import { findAdminNavItem, placeholderCopy, type AdminSection } from "./adminNav";

export function AdminPlaceholder({ section }: { section: AdminSection }) {
  const item = findAdminNavItem(section);
  const copy = placeholderCopy[section];
  const title = copy?.title ?? item?.label ?? "Bereich";
  const body = copy?.body ?? "Dieser Bereich ist noch nicht freigeschaltet.";

  return (
    <section className="overflow-hidden rounded-2xl border border-forest/10 bg-white shadow-[0_12px_40px_rgba(16,36,28,0.06)]">
      <div className="border-b border-forest/10 bg-gradient-to-r from-forest to-forest/90 px-5 py-4 text-cream">
        <p className="text-[11px] uppercase tracking-[0.16em] text-cream/60">Noch nicht angebunden</p>
        <h1 className="mt-1 font-display text-3xl leading-none">{title}</h1>
      </div>
      <div className="px-5 py-6">
        <p className="max-w-2xl text-sm leading-6 text-mute">{body}</p>
        <p className="mt-4 text-xs text-mute">Es werden keine Beispieldaten angezeigt. Der Menüpunkt bleibt sichtbar, damit die Bedienung dem bisherigen Admin entspricht.</p>
      </div>
    </section>
  );
}
