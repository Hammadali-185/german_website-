export class CatalogUnavailableError extends Error {
  readonly code = "CATALOG_UNAVAILABLE";

  constructor(message = "Speisekarte und Restaurantdaten sind derzeit nicht verfügbar.") {
    super(message);
    this.name = "CatalogUnavailableError";
  }
}
