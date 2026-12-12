import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/services/products/products.service", () => ({
  listCategories: vi.fn(),
  listProducts: vi.fn(),
}));

vi.mock("@/server/services/restaurant/restaurant.service", () => ({
  getRestaurant: vi.fn(),
}));

vi.mock("@/server/services/restaurant/legal.service", () => ({
  getLegal: vi.fn(),
}));

vi.mock("@/server/services/delivery/delivery.service", () => ({
  listDeliveryAreas: vi.fn(),
}));

import { listCategories, listProducts } from "@/server/services/products/products.service";
import { getRestaurant } from "@/server/services/restaurant/restaurant.service";
import { getLegal } from "@/server/services/restaurant/legal.service";
import { listDeliveryAreas } from "@/server/services/delivery/delivery.service";
import { CatalogUnavailableError, loadAreas, loadLegal, loadSite } from "../catalog";

const restaurant = {
  publicName: "Pizza Blitz",
  tradeName: "Toni's Pizzablitz Östringen",
  legalName: "Snober",
  ownerName: "Owner",
  street: "Kuhngasse 1",
  postalCode: "76684",
  city: "Östringen",
  phone: "07253 26560",
  phoneInternational: "+49725326560",
  fax: "",
  faxInternational: "",
  email: null,
  facebookUrl: null,
  website: "https://example.com",
  latitude: 49.2,
  longitude: 8.7,
  logo: "/logo.png",
  yearsClaim: "30",
  timezone: "Europe/Berlin",
  pickupMinimumCents: 0,
  holidayMode: false,
  hours: [{ id: "h1", day: "thursday", label: "Donnerstag", opens: "15:45", closes: "22:59" }],
  announcement: null,
};

describe("loadSite database path", () => {
  beforeEach(() => {
    vi.mocked(getRestaurant).mockReset();
    vi.mocked(listCategories).mockReset();
    vi.mocked(listProducts).mockReset();
    vi.mocked(listDeliveryAreas).mockReset();
    vi.mocked(getLegal).mockReset();
  });

  it("returns database IDs with ordering enabled and never file-* ids", async () => {
    vi.mocked(getRestaurant).mockResolvedValue(restaurant as never);
    vi.mocked(listCategories).mockResolvedValue([
      { id: "cat1", slug: "pizza", name: "Pizza", image: null, sortOrder: 1, publishedCount: 1 },
    ]);
    vi.mocked(listProducts).mockResolvedValue([
      {
        id: "prod_db_1",
        sku: "100",
        name: "Margherita",
        description: "Tomato",
        allergenCodes: "",
        available: true,
        isOffer: false,
        image: null,
        category: { id: "cat1", slug: "pizza", name: "Pizza" },
        fromPriceCents: 700,
        customizable: false,
        orderingEnabled: true,
        variants: [
          {
            id: "var_db_1",
            label: "Normal",
            detail: "",
            priceCents: 700,
            includedExtraCount: 0,
            choiceGroups: [],
            extras: [],
          },
        ],
      },
    ] as never);

    const site = await loadSite();
    expect(site.source).toBe("api");
    expect(site.products[0]?.id).toBe("prod_db_1");
    expect(site.products[0]?.id.startsWith("file-")).toBe(false);
    expect(site.products[0]?.orderingEnabled).toBe(true);
    expect(site.restaurant.open === true || site.restaurant.open === false).toBe(true);
    expect(site.restaurant.tradeName).toBe("Pizzablitz Östringen");
    expect(site.restaurant.tradeName).not.toMatch(/toni/i);
  });

  it("surfaces CatalogUnavailableError when the database catalog is empty", async () => {
    vi.mocked(getRestaurant).mockResolvedValue(restaurant as never);
    vi.mocked(listCategories).mockResolvedValue([]);
    vi.mocked(listProducts).mockResolvedValue([]);
    await expect(loadSite()).rejects.toBeInstanceOf(CatalogUnavailableError);
  });

  it("loads delivery areas from the database", async () => {
    vi.mocked(listDeliveryAreas).mockResolvedValue([
      {
        id: "area1",
        postalCode: "76684",
        locality: "Östringen",
        minimumOrderCents: 1200,
        deliveryFeeCents: 150,
      },
    ] as never);
    const areas = await loadAreas();
    expect(areas[0]?.id).toBe("area1");
  });

  it("loads legal pages via DATA_DIR-backed service", async () => {
    vi.mocked(getLegal).mockResolvedValue({
      heading: "Impressum",
      content: "Impressum body",
      sourceUrl: "https://example.com",
    });
    const legal = await loadLegal("impressum");
    expect(legal.heading).toBe("Impressum");
  });
});
