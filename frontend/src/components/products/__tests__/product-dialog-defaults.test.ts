import { describe, expect, it } from "vitest";
import type { Variant } from "@/types/catalog";

/** Mirrors ProductDialog defaultChoicesForVariant (required / SELECT pre-select). */
function defaultChoicesForVariant(next: Variant | undefined): Record<string, string> {
  if (!next) return {};
  const defaults: Record<string, string> = {};
  for (const group of next.choiceGroups) {
    const first = group.options[0]?.id;
    if (!first) continue;
    if (group.selectionType === "SELECT" || group.required) {
      defaults[group.id] = first;
    }
  }
  return defaults;
}

describe("product dialog required-choice defaults", () => {
  it("pre-selects the first option for required RADIO groups", () => {
    const variant = {
      id: "v1",
      label: "Standard",
      detail: "",
      priceCents: 1000,
      includedExtraCount: 0,
      extras: [],
      choiceGroups: [
        {
          id: "g1",
          name: "1.Ihre Wahl",
          selectionType: "RADIO" as const,
          required: true,
          options: [
            { id: "o1", label: "A", priceCents: 0 },
            { id: "o2", label: "B", priceCents: 0 },
          ],
        },
      ],
    } satisfies Variant;

    expect(defaultChoicesForVariant(variant)).toEqual({ g1: "o1" });
  });

  it("does not pre-select optional RADIO groups", () => {
    const variant = {
      id: "v1",
      label: "Standard",
      detail: "",
      priceCents: 1000,
      includedExtraCount: 0,
      extras: [],
      choiceGroups: [
        {
          id: "g2",
          name: "Optional",
          selectionType: "RADIO" as const,
          required: false,
          options: [{ id: "o9", label: "X", priceCents: 0 }],
        },
      ],
    } satisfies Variant;

    expect(defaultChoicesForVariant(variant)).toEqual({});
  });
});
