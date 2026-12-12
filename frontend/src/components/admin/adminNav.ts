import type { LucideIcon } from "lucide-react";
import {
  Archive,
  BadgePercent,
  BarChart3,
  Bookmark,
  Boxes,
  Clock3,
  Contact,
  LayoutDashboard,
  MapPinned,
  Package,
  Percent,
  Phone,
  Printer,
  Receipt,
  Settings,
  ShoppingBag,
  Ticket,
  Truck,
  Users,
  WalletCards,
} from "lucide-react";

export type AdminSection =
  | "dashboard"
  | "catalog-categories"
  | "catalog-products"
  | "catalog-variants"
  | "catalog-extras"
  | "catalog-areas"
  | "catalog-hours"
  | "sales-orders"
  | "sales-deliveries"
  | "invoices"
  | "printing"
  | "customers"
  | "coupons"
  | "discounts"
  | "offers"
  | "extensions-payments"
  | "system-settings"
  | "system-contact"
  | "reports"
  | "phone-orders"
  | "archive";

export type AdminNavItem = {
  id: AdminSection;
  label: string;
  icon: LucideIcon;
};

export type AdminNavGroup = {
  label: string;
  items: AdminNavItem[];
};

export const adminNavGroups: AdminNavGroup[] = [
  {
    label: "Übersicht",
    items: [{ id: "dashboard", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    label: "Katalog",
    items: [
      { id: "catalog-categories", label: "Kategorien", icon: Boxes },
      { id: "catalog-products", label: "Produkte", icon: Package },
      { id: "catalog-variants", label: "Produkte Optionen", icon: Archive },
      { id: "catalog-extras", label: "Extra", icon: Bookmark },
      { id: "catalog-areas", label: "PLZ Mindestbestellwert", icon: MapPinned },
      { id: "catalog-hours", label: "Öffnungszeiten", icon: Clock3 },
    ],
  },
  {
    label: "Verkäufe",
    items: [
      { id: "sales-orders", label: "Aufträge", icon: ShoppingBag },
      { id: "phone-orders", label: "Telefonbestellungen", icon: Phone },
      { id: "invoices", label: "Rechnungen", icon: Receipt },
      { id: "printing", label: "Drucker", icon: Printer },
      { id: "sales-deliveries", label: "Lieferungen", icon: Truck },
    ],
  },
  {
    label: "Kunden",
    items: [{ id: "customers", label: "Kunden", icon: Users }],
  },
  {
    label: "Marketing",
    items: [
      { id: "coupons", label: "Aktionsgutscheine", icon: Ticket },
      { id: "discounts", label: "Rabatte", icon: Percent },
      { id: "offers", label: "Angebote", icon: BadgePercent },
    ],
  },
  {
    label: "System",
    items: [
      { id: "system-settings", label: "Einstellungen", icon: Settings },
      { id: "extensions-payments", label: "Zahlungen", icon: WalletCards },
      { id: "system-contact", label: "Kontakt", icon: Contact },
    ],
  },
  {
    label: "Berichte",
    items: [{ id: "reports", label: "Berichte", icon: BarChart3 }],
  },
];

export function findAdminNavItem(id: AdminSection) {
  return adminNavGroups.flatMap((group) => group.items).find((item) => item.id === id);
}
