import type { LucideIcon } from "lucide-react";
import {
  Archive,
  BadgePercent,
  BarChart3,
  Bell,
  Bookmark,
  Boxes,
  Clock3,
  Contact,
  DatabaseBackup,
  FileText,
  Gift,
  Globe,
  Image,
  Layers,
  LayoutDashboard,
  MapPinned,
  Percent,
  Package,
  Printer,
  Puzzle,
  Receipt,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShoppingBag,
  Ticket,
  Truck,
  UserCog,
  Users,
  WalletCards,
} from "lucide-react";

export type AdminSection =
  | "dashboard"
  | "catalog-categories"
  | "catalog-products"
  | "catalog-variants"
  | "catalog-extras"
  | "catalog-options"
  | "catalog-info"
  | "catalog-areas"
  | "catalog-hours"
  | "catalog-welcome"
  | "sales-orders"
  | "sales-deliveries"
  | "sales-returns"
  | "invoices"
  | "printing"
  | "customers"
  | "customer-groups"
  | "customer-ip"
  | "coupons"
  | "discounts"
  | "offers"
  | "gift-cards"
  | "extensions-modules"
  | "extensions-payments"
  | "extensions-feeds"
  | "system-settings"
  | "system-banner"
  | "system-users"
  | "system-roles"
  | "system-contact"
  | "system-logs"
  | "system-backup"
  | "reports";

export type AdminNavItem = {
  id: AdminSection;
  label: string;
  icon: LucideIcon;
  ready: boolean;
};

export type AdminNavGroup = {
  label: string;
  items: AdminNavItem[];
};

export const adminNavGroups: AdminNavGroup[] = [
  {
    label: "Übersicht",
    items: [{ id: "dashboard", label: "Dashboard", icon: LayoutDashboard, ready: true }],
  },
  {
    label: "Katalog",
    items: [
      { id: "catalog-categories", label: "Kategorien", icon: Boxes, ready: true },
      { id: "catalog-products", label: "Produkte", icon: Package, ready: true },
      { id: "catalog-variants", label: "Produkte Optionen", icon: Archive, ready: true },
      { id: "catalog-extras", label: "Extra", icon: Bookmark, ready: true },
      { id: "catalog-options", label: "Auswahlgruppen", icon: Layers, ready: false },
      { id: "catalog-info", label: "Informationen", icon: FileText, ready: false },
      { id: "catalog-areas", label: "PLZ Mindestbestellwert", icon: MapPinned, ready: true },
      { id: "catalog-hours", label: "Öffnungszeiten", icon: Clock3, ready: true },
      { id: "catalog-welcome", label: "Willkommen-Text", icon: Bell, ready: false },
    ],
  },
  {
    label: "Verkäufe",
    items: [
      { id: "sales-orders", label: "Aufträge", icon: ShoppingBag, ready: true },
      { id: "invoices", label: "Rechnungen", icon: Receipt, ready: true },
      { id: "printing", label: "Drucker", icon: Printer, ready: true },
      { id: "sales-deliveries", label: "Lieferungen", icon: Truck, ready: true },
      { id: "sales-returns", label: "Retouren", icon: RotateCcw, ready: false },
    ],
  },
  {
    label: "Kunden",
    items: [
      { id: "customers", label: "Kunden", icon: Users, ready: true },
      { id: "customer-groups", label: "Kundengruppen", icon: UserCog, ready: false },
      { id: "customer-ip", label: "IP-Negativliste", icon: ShieldAlert, ready: false },
    ],
  },
  {
    label: "Marketing",
    items: [
      { id: "coupons", label: "Aktionsgutscheine", icon: Ticket, ready: true },
      { id: "discounts", label: "Rabatte", icon: Percent, ready: true },
      { id: "offers", label: "Angebote", icon: BadgePercent, ready: true },
      { id: "gift-cards", label: "Geschenkgutscheine", icon: Gift, ready: false },
    ],
  },
  {
    label: "Erweiterungen",
    items: [
      { id: "extensions-modules", label: "Module", icon: Puzzle, ready: true },
      { id: "extensions-payments", label: "Zahlungen", icon: WalletCards, ready: true },
      { id: "extensions-feeds", label: "Produktfeeds", icon: Globe, ready: false },
    ],
  },
  {
    label: "System",
    items: [
      { id: "system-settings", label: "Einstellungen", icon: Settings, ready: true },
      { id: "system-banner", label: "Banner", icon: Image, ready: false },
      { id: "system-users", label: "Benutzer", icon: Users, ready: false },
      { id: "system-roles", label: "Benutzergruppen", icon: UserCog, ready: false },
      { id: "system-contact", label: "Kontakt", icon: Contact, ready: true },
      { id: "system-logs", label: "Fehlerprotokoll", icon: FileText, ready: false },
      { id: "system-backup", label: "Datensicherung", icon: DatabaseBackup, ready: false },
    ],
  },
  {
    label: "Berichte",
    items: [{ id: "reports", label: "Berichte", icon: BarChart3, ready: true }],
  },
];

export function findAdminNavItem(id: AdminSection) {
  return adminNavGroups.flatMap((group) => group.items).find((item) => item.id === id);
}

export const placeholderCopy: Partial<Record<AdminSection, { title: string; body: string }>> = {
  "catalog-options": {
    title: "Auswahlgruppen",
    body: "Die Auswahlgruppen der Speisekarte sind angebunden, ein eigener Admin-Editor folgt noch. Größenpreise liegen unter Produkte Optionen.",
  },
  "catalog-info": {
    title: "Informationen",
    body: "Rechtstexte und Infoseiten werden noch nicht in diesem Portal bearbeitet.",
  },
  "catalog-welcome": {
    title: "Willkommen-Text",
    body: "Ein eigener Editor für den Begrüßungstext ist noch nicht freigeschaltet.",
  },
  "sales-returns": {
    title: "Retouren",
    body: "Retouren gibt es im neuen Shop noch nicht als eigenen Bereich. Stornierte Aufträge bleiben unter Aufträge sichtbar.",
  },
  "customer-groups": {
    title: "Kundengruppen",
    body: "Kundengruppen sind im neuen System noch nicht angelegt.",
  },
  "customer-ip": {
    title: "IP-Negativliste",
    body: "Eine IP-Sperrliste ist noch nicht angebunden.",
  },
  "gift-cards": {
    title: "Geschenkgutscheine",
    body: "Geschenkgutscheine mit Guthaben folgen später. Aktionscodes liegen unter Aktionsgutscheine.",
  },
  "extensions-feeds": {
    title: "Produktfeeds",
    body: "Externe Produktfeeds sind im neuen Shop nicht vorgesehen.",
  },
  "system-banner": {
    title: "Banner",
    body: "Banner-Verwaltung ist noch nicht freigeschaltet.",
  },
  "system-users": {
    title: "Benutzer",
    body: "Weitere Admin-Benutzer können hier später verwaltet werden.",
  },
  "system-roles": {
    title: "Benutzergruppen",
    body: "Rollen und Rechtegruppen folgen in einem späteren Schritt.",
  },
  "system-logs": {
    title: "Fehlerprotokoll",
    body: "Ein zentrales Fehlerprotokoll ist noch nicht angebunden.",
  },
  "system-backup": {
    title: "Datensicherung",
    body: "Sicherungen laufen über die Hosting-/Datenbank-Umgebung, nicht über dieses Portal.",
  },
};
