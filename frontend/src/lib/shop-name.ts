const TONI_SHOP = /toni['’`]?s\s+pizzablitz/gi;
const TONNY_SHOP = /tonn?y['’`]?s?\s+pizzablits/gi;

/** Remove the old shop wording from a longer text without trimming the rest. */
export function hideToniName(value: string): string {
  return value.replace(TONI_SHOP, "Pizzablitz").replace(TONNY_SHOP, "Pizzablitz");
}

/** Drop the old "Toni's Pizzablitz" wording from anything a customer, admin, or printer can see. */
export function publicShopName(value: string | null | undefined): string {
  return hideToniName(value ?? "").replace(/[ \t]{2,}/g, " ").trim();
}
