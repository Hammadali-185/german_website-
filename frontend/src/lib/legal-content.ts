import { unstable_cache } from "next/cache";
import { getLegal } from "@/server/services/restaurant/legal.service";
import { HttpError } from "@/server/utils/http";
import { CatalogUnavailableError } from "@/lib/catalog-errors";

const LEGAL_REVALIDATE_SECONDS = 60;

const getCachedLegal = unstable_cache(
  async (page: "impressum" | "agb" | "datenschutz" | "allergene") => getLegal(page),
  ["pb-legal-page"],
  { revalidate: LEGAL_REVALIDATE_SECONDS, tags: ["catalog"] },
);

function isMissingNextCache(error: unknown) {
  return error instanceof Error && error.message.includes("incrementalCache missing");
}

/** File-backed legal pages — safe to prerender without DATABASE_URL. */
export async function loadLegal(page: "impressum" | "agb" | "datenschutz" | "allergene") {
  try {
    try {
      return await getCachedLegal(page);
    } catch (error) {
      if (isMissingNextCache(error)) return await getLegal(page);
      throw error;
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const detail = error instanceof Error ? error.message : "Unbekannter Fehler";
    throw new CatalogUnavailableError(`Rechtstext konnte nicht geladen werden (${detail}).`);
  }
}
