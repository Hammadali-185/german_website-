"use client";

import { api, warmApi } from "@/lib/api";
import { openSocket, rememberEvent, type LiveSocket } from "@/lib/realtime";
import { createLiveFallback } from "@pizzablitz/shared";
import { LogOut, Menu, PanelLeft, Store, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { adminNavGroups, findAdminNavItem, type AdminSection } from "./adminNav";
import { AdminPlaceholder } from "./AdminPlaceholder";
import { CatalogDesk } from "./CatalogDesk";
import { ContactDesk } from "./ContactDesk";
import { CouponDesk } from "./CouponDesk";
import { CustomerDesk } from "./CustomerDesk";
import { DashboardHome } from "./DashboardHome";
import { AreasPanel, HoursPanel, SettingsPanel } from "./ExistingPanels";
import { OffersDesk } from "./OffersDesk";
import { OrderDesk } from "./OrderDesk";
import { ReportsDesk } from "./ReportsDesk";
import { StatusDesk } from "./StatusDesk";

type AdminUser = { id: string; email: string; firstName: string; lastName: string; role: string };
type Area = Parameters<typeof SettingsPanel>[0]["areas"][number];
type Hour = Parameters<typeof SettingsPanel>[0]["hours"][number];
type Promotion = Parameters<typeof SettingsPanel>[0]["promotion"];

function beep() {
  const context = new AudioContext();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.frequency.value = 880;
  gain.gain.value = 0.04;
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + 0.18);
  oscillator.onended = () => void context.close();
}

function needsSettings(section: AdminSection) {
  return section === "system-settings" || section === "catalog-areas" || section === "catalog-hours";
}

export function AdminDashboard() {
  const [user, setUser] = useState<AdminUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [section, setSection] = useState<AdminSection>("dashboard");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const [areas, setAreas] = useState<Area[]>([]);
  const [hours, setHours] = useState<Hour[]>([]);
  const [promotion, setPromotion] = useState<Promotion>(null);
  const [holidayMode, setHolidayMode] = useState(false);
  const [pickupMinimum, setPickupMinimum] = useState(0);
  const [preparationMinutes, setPreparationMinutes] = useState<number | null>(null);
  const [deliveryMinutesPerKm, setDeliveryMinutesPerKm] = useState<number | null>(null);
  const [live, setLive] = useState(false);
  const [sound, setSound] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [freshIds, setFreshIds] = useState<string[]>([]);
  const seenEvents = useRef(new Set<string>());
  const socketGeneration = useRef(0);

  const activeItem = useMemo(() => findAdminNavItem(section), [section]);

  useEffect(() => {
    setSound(window.localStorage.getItem("pb-order-sound") === "1");
    setCollapsed(window.localStorage.getItem("pb-admin-sidebar") === "1");
    const groups: Record<string, boolean> = {};
    for (const group of adminNavGroups) groups[group.label] = true;
    setOpenGroups(groups);
    void warmApi();
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    api<{ user: AdminUser | null }>("/api/auth/me", { signal: controller.signal })
      .then((result) => setUser(result.user && result.user.role === "ADMIN" ? result.user : null))
      .catch(() => setUser(null))
      .finally(() => {
        window.clearTimeout(timeout);
        setChecking(false);
      });
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, []);

  async function loadSettings() {
    const [restaurant, nextAreas] = await Promise.all([
      api<{ holidayMode: boolean; pickupMinimumCents: number; preparationMinutes: number | null; deliveryMinutesPerKm: number | null; hours: Hour[]; announcement: Promotion }>("/api/restaurant"),
      api<Area[]>("/api/delivery/areas"),
    ]);
    setHours(restaurant.hours);
    setPromotion(restaurant.announcement);
    setHolidayMode(restaurant.holidayMode);
    setPickupMinimum(restaurant.pickupMinimumCents);
    setPreparationMinutes(restaurant.preparationMinutes);
    setDeliveryMinutesPerKm(restaurant.deliveryMinutesPerKm);
    setAreas(nextAreas);
    return restaurant;
  }

  useEffect(() => {
    if (!user) return;
    setError("");
    const task = needsSettings(section) ? loadSettings() : Promise.resolve();
    task.catch((caught) => setError(caught instanceof Error ? caught.message : "Admin-Daten konnten nicht geladen werden."));
  }, [section, user]);

  useEffect(() => {
    if (!user) return;
    const generation = socketGeneration.current + 1;
    socketGeneration.current = generation;
    // Poll while offline so kitchen boards stay usable if Socket.IO drops in production.
    const fallback = createLiveFallback(8000, () => setRefreshKey((value) => value + 1));

    function bump() {
      setRefreshKey((value) => value + 1);
    }

    const socket: LiveSocket = openSocket({
      getAuth: async () => {
        const ticket = await api<{ token: string }>("/api/realtime/ticket", { method: "POST", body: "{}" });
        return { ticket: ticket.token };
      },
    });

    socket.on("connect", () => {
      if (generation !== socketGeneration.current) return;
      setLive(true);
      fallback.connected();
      bump();
      socket.emit("admin:join");
    });
    socket.on("disconnect", () => {
      if (generation !== socketGeneration.current) return;
      setLive(false);
      fallback.disconnected();
    });
    socket.on("connect_error", () => {
      if (generation !== socketGeneration.current) return;
      setLive(false);
      fallback.disconnected();
    });
    socket.on("order:new", (event: { eventId: string; order: { id: string } }) => {
      if (generation !== socketGeneration.current) return;
      if (!rememberEvent(seenEvents.current, event.eventId)) return;
      setFreshIds((current) => (current.includes(event.order.id) ? current : [event.order.id, ...current].slice(0, 30)));
      bump();
      if (window.localStorage.getItem("pb-order-sound") === "1") beep();
    });
    socket.on("order:status", (event: { eventId: string }) => {
      if (generation !== socketGeneration.current) return;
      if (!rememberEvent(seenEvents.current, event.eventId)) return;
      bump();
    });
    socket.on("order:payment", (event: { eventId: string }) => {
      if (generation !== socketGeneration.current) return;
      if (!rememberEvent(seenEvents.current, event.eventId)) return;
      bump();
    });

    function onVisibility() {
      if (document.visibilityState !== "visible") return;
      bump();
      if (!socket.connected) socket.connect();
    }
    function onOnline() {
      bump();
      if (!socket.connected) socket.connect();
    }

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      fallback.stop();
      socket.disconnect();
    };
  }, [user]);

  if (!user) {
    return (
      <div className="grid min-h-screen place-items-center bg-paper px-4">
        <div className="rounded-2xl border border-forest/10 bg-white p-6 shadow-[0_12px_40px_rgba(16,36,28,0.06)]">
          <p>Dieser Bereich ist nur für die Verwaltung.</p>
          <p className="mt-2 text-sm text-mute">
            {checking ? "Sitzung wird im Hintergrund geprüft…" : "Bitte zuerst anmelden."}
          </p>
          <Link href="/login" className="mt-4 inline-block text-brand">Anmelden</Link>
        </div>
      </div>
    );
  }

  function go(id: AdminSection) {
    setSection(id);
    setMobileOpen(false);
  }

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className={`flex items-center gap-3 border-b border-white/10 px-4 py-5 ${collapsed ? "justify-center" : ""}`}>
        <img src="/images/original/logo.png" alt="" className="h-10 w-10 rounded-full bg-white/10 object-contain p-1" />
        {collapsed ? null : (
          <div>
            <p className="font-display text-xl leading-none text-cream">Pizza Blitz</p>
            <p className="mt-1 text-[11px] uppercase tracking-[0.14em] text-cream/45">Admin</p>
          </div>
        )}
      </div>
      <nav className="flex-1 space-y-3 overflow-y-auto px-2 py-4">
        {adminNavGroups.map((group) => {
          const open = openGroups[group.label] ?? true;
          return (
            <div key={group.label}>
              {collapsed ? null : (
                <button
                  type="button"
                  className="flex w-full items-center justify-between px-3 pb-2 text-[11px] uppercase tracking-[0.16em] text-cream/40"
                  onClick={() => setOpenGroups((current) => ({ ...current, [group.label]: !open }))}
                >
                  <span>{group.label}</span>
                  <span>{open ? "−" : "+"}</span>
                </button>
              )}
              {collapsed || open ? (
                <div className="grid gap-1">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = section === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={item.label}
                        onClick={() => go(item.id)}
                        className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-left text-sm transition ${
                          active ? "bg-brand text-white shadow-sm" : "text-cream/75 hover:bg-white/10"
                        } ${collapsed ? "justify-center" : ""}`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        {collapsed ? null : (
                          <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                            <span className="truncate">{item.label}</span>
                            {!item.ready ? <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] uppercase tracking-[0.08em] text-cream/55">Folgt</span> : null}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </nav>
      <div className="border-t border-white/10 p-3">
        {collapsed ? null : (
          <div className="px-2 pb-3">
            <p className="truncate text-sm text-cream">{user.firstName} {user.lastName}</p>
            <p className="truncate text-xs text-cream/50">{user.email}</p>
          </div>
        )}
        <button
          type="button"
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 text-sm text-cream/80 hover:bg-white/10"
          onClick={() => void api("/api/auth/logout", { method: "POST" }).then(() => { window.location.href = "/login"; })}
        >
          <LogOut className="h-4 w-4" />
          {collapsed ? null : "Abmelden"}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[radial-gradient(900px_420px_at_0%_-10%,rgba(14,122,95,0.10),transparent_60%),#E7F0EB] text-ink">
      <aside className={`fixed inset-y-0 left-0 z-40 hidden bg-forest transition-[width] lg:block ${collapsed ? "w-[4.5rem]" : "w-72"}`}>{sidebar}</aside>
      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" aria-label="Menü schließen" className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="relative h-full w-80 bg-forest">{sidebar}</aside>
        </div>
      ) : null}
      <div className={collapsed ? "lg:pl-[4.5rem]" : "lg:pl-72"}>
        <header className="sticky top-0 z-30 flex min-h-16 flex-wrap items-center gap-3 border-b border-forest/10 bg-cream/90 px-4 backdrop-blur">
          <button type="button" className="grid h-10 w-10 place-items-center rounded-xl border border-forest/10 bg-white lg:hidden" aria-label="Menü" onClick={() => setMobileOpen(true)}>
            {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
          <button
            type="button"
            className="hidden h-10 w-10 place-items-center rounded-xl border border-forest/10 bg-white lg:grid"
            aria-label="Seitenleiste einklappen"
            onClick={() => {
              setCollapsed((value) => {
                window.localStorage.setItem("pb-admin-sidebar", value ? "0" : "1");
                return !value;
              });
            }}
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          <div>
            <p className="text-sm font-medium">{activeItem?.label}</p>
            <p className="text-xs text-mute">Angemeldet als {user.firstName} {user.lastName}</p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 rounded-full border border-forest/10 bg-white px-3 py-2 text-sm">
              <input
                type="checkbox"
                checked={sound}
                onChange={(event) => {
                  setSound(event.target.checked);
                  window.localStorage.setItem("pb-order-sound", event.target.checked ? "1" : "0");
                }}
              />
              Ton
            </label>
            <span className={`rounded-full px-3 py-2 text-xs font-medium ${live ? "bg-brand/15 text-brand-deep" : "bg-white text-mute"}`}>
              {live ? "Live" : "Getrennt"}
            </span>
            <Link href="/" className="inline-flex min-h-10 items-center gap-2 rounded-full border border-forest/10 bg-white px-3 text-sm">
              <Store className="h-4 w-4" />
              Zum Shop
            </Link>
          </div>
        </header>
        <main className="px-4 py-6 sm:px-6">
          {error ? <p className="mb-4 rounded-2xl border border-brand/20 bg-white p-4 text-sm text-brand">{error}</p> : null}
          {section === "dashboard" ? <DashboardHome refreshKey={refreshKey} live={live} /> : null}
          {section === "sales-orders" ? <OrderDesk mode="orders" refreshKey={refreshKey} freshIds={freshIds} /> : null}
          {section === "sales-deliveries" ? <OrderDesk mode="deliveries" refreshKey={refreshKey} freshIds={freshIds} /> : null}
          {section === "catalog-products" ? <CatalogDesk initialTab="products" showTabs={false} /> : null}
          {section === "catalog-categories" ? <CatalogDesk initialTab="categories" showTabs={false} /> : null}
          {section === "catalog-variants" ? <CatalogDesk initialTab="variants" showTabs={false} /> : null}
          {section === "catalog-extras" ? <CatalogDesk initialTab="extras" showTabs={false} /> : null}
          {section === "customers" ? <CustomerDesk refreshKey={refreshKey} /> : null}
          {section === "reports" ? <ReportsDesk refreshKey={refreshKey} /> : null}
          {section === "coupons" ? <CouponDesk refreshKey={refreshKey} /> : null}
          {section === "offers" ? <OffersDesk refreshKey={refreshKey} /> : null}
          {section === "extensions-modules" ? <StatusDesk mode="extensions" /> : null}
          {section === "extensions-payments" ? <StatusDesk mode="connections" /> : null}
          {section === "system-contact" ? <ContactDesk refreshKey={refreshKey} /> : null}
          {section === "catalog-areas" ? <AreasPanel areas={areas} /> : null}
          {section === "catalog-hours" ? (
            <HoursPanel
              hours={hours}
              holidayMode={holidayMode}
              pickupMinimum={pickupMinimum}
              preparationMinutes={preparationMinutes}
              deliveryMinutesPerKm={deliveryMinutesPerKm}
              onHoliday={setHolidayMode}
              onPickup={setPickupMinimum}
              onPreparation={setPreparationMinutes}
              onTravel={setDeliveryMinutesPerKm}
              onSaveRestaurant={() => api("/api/admin/restaurant", { method: "PATCH", body: JSON.stringify({ holidayMode, pickupMinimumCents: pickupMinimum, preparationMinutes, deliveryMinutesPerKm }) })}
              showRestaurantFields={false}
            />
          ) : null}
          {section === "system-settings" ? (
            <SettingsPanel
              hours={hours}
              areas={areas}
              promotion={promotion}
              holidayMode={holidayMode}
              pickupMinimum={pickupMinimum}
              onHoliday={setHolidayMode}
              onPickup={setPickupMinimum}
              preparationMinutes={preparationMinutes}
              deliveryMinutesPerKm={deliveryMinutesPerKm}
              onPreparation={setPreparationMinutes}
              onTravel={setDeliveryMinutesPerKm}
              onSaveRestaurant={() => api("/api/admin/restaurant", { method: "PATCH", body: JSON.stringify({ holidayMode, pickupMinimumCents: pickupMinimum, preparationMinutes, deliveryMinutesPerKm }) })}
            />
          ) : null}
          {!activeItem?.ready ? <AdminPlaceholder section={section} /> : null}
        </main>
      </div>
    </div>
  );
}
