import { describe, expect, it } from "vitest";
import { exactMenuProduct, menuNumberNeedles } from "../phone-catalog";

const dishes = [
  { id: "yufka", sku: "2" },
  { id: "tacos", sku: "136" },
  { id: "tacos-veg", sku: "136a" },
  { id: "salami", sku: "102" },
  { id: "tiramisu", sku: "020" },
  { id: "lachs", sku: "147" },
  { id: "rigatoni", sku: "147" },
];

describe("menuNumberNeedles", () => {
  it("accepts a menu number and its printed variants", () => {
    expect(menuNumberNeedles("102")).toEqual(["102"]);
    expect(menuNumberNeedles("136a")).toEqual(["136a"]);
    expect(menuNumberNeedles("020")).toEqual(["020", "20"]);
    expect(menuNumberNeedles("2")).toEqual(["2", "002"]);
  });

  it("rejects a dish name", () => {
    expect(menuNumberNeedles("Salami")).toBeNull();
    expect(menuNumberNeedles("")).toBeNull();
  });
});

describe("exactMenuProduct", () => {
  it("returns the one dish for a finished number", () => {
    expect(exactMenuProduct("102", dishes)?.id).toBe("salami");
    expect(exactMenuProduct("136a", dishes)?.id).toBe("tacos-veg");
    expect(exactMenuProduct("020", dishes)?.id).toBe("tiramisu");
    expect(exactMenuProduct("2", dishes)?.id).toBe("yufka");
  });

  it("waits while a letter variant of that number still exists", () => {
    expect(exactMenuProduct("136", dishes)).toBeNull();
  });

  it("does not pick one dish when two share the number", () => {
    expect(exactMenuProduct("147", dishes)).toBeNull();
  });
});
