"use client";

import { api } from "@/lib/api";
import { useEffect, useState } from "react";

type ContactMessage = {
  id: string;
  name: string;
  email: string;
  message: string;
  createdAt: string;
  read: boolean;
};

export function ContactDesk({ refreshKey = 0 }: { refreshKey?: number }) {
  const [items, setItems] = useState<ContactMessage[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api<ContactMessage[]>("/api/admin/messages")
      .then((next) => {
        if (cancelled) return;
        setItems(next);
        setSelected((current) => current ?? next[0]?.id ?? null);
      })
      .catch((caught) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "Nachrichten konnten nicht geladen werden.");
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const active = items.find((item) => item.id === selected) ?? null;

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <section className="overflow-hidden rounded-2xl border border-forest/10 bg-white shadow-[0_12px_40px_rgba(16,36,28,0.06)]">
        <div className="border-b border-forest/10 px-5 py-4">
          <h1 className="font-display text-3xl leading-none">Kontakt</h1>
          <p className="mt-2 text-sm text-mute">Eingegangene Nachrichten aus dem Kontaktformular.</p>
        </div>
        {error ? <p className="px-5 py-3 text-sm text-brand">{error}</p> : null}
        <div className="divide-y divide-forest/5">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelected(item.id)}
              className={`flex w-full flex-col gap-1 px-5 py-4 text-left transition ${selected === item.id ? "bg-paper" : "hover:bg-paper/70"}`}
            >
              <span className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-medium">{item.name}</span>
                <span className="text-xs text-mute">{new Date(item.createdAt).toLocaleString("de-DE")}</span>
              </span>
              <span className="text-sm text-mute">{item.email}</span>
            </button>
          ))}
          {!items.length && !error ? <p className="px-5 py-8 text-sm text-mute">Keine Nachrichten vorhanden.</p> : null}
        </div>
      </section>
      <aside className="min-w-0 rounded-2xl border border-forest/10 bg-white p-5 shadow-[0_12px_40px_rgba(16,36,28,0.06)] lg:sticky lg:top-20">
        <h2 className="font-display text-2xl leading-none">Nachricht</h2>
        {active ? (
          <div className="mt-4 space-y-3 text-sm">
            <p><span className="text-mute">Name</span><br />{active.name}</p>
            <p><span className="text-mute">E-Mail</span><br /><a className="text-brand underline" href={`mailto:${active.email}`}>{active.email}</a></p>
            <p className="whitespace-pre-wrap rounded-xl bg-paper px-3 py-3 leading-6">{active.message}</p>
          </div>
        ) : (
          <p className="mt-4 text-sm text-mute">Eine Nachricht auswählen.</p>
        )}
      </aside>
    </div>
  );
}
