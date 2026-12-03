import { StaticSiteChrome } from "@/components/layout/StaticSiteChrome";

/** Legal/info pages read JSON from DATA_DIR — no database access. */
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return <StaticSiteChrome>{children}</StaticSiteChrome>;
}