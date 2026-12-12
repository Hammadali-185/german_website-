import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";

export async function searchStaffProducts(raw: string) {
  const q = raw.trim().slice(0, 80);
  if (q.length < 2) return [];
  const products = await prisma.product.findMany({
    where: { available: true, name: { contains: q, mode: "insensitive" } },
    include: { variants: { select: { priceCents: true } } },
    orderBy: { name: "asc" },
    take: 8,
  });
  return products.map((product) => ({
    id: product.id,
    name: product.name,
    minPriceCents: product.variants.reduce((min, variant) => Math.min(min, variant.priceCents), product.variants[0]?.priceCents ?? 0),
  }));
}

export async function staffProduct(id: string) {
  const product = await prisma.product.findFirst({
    where: { id, available: true },
    include: {
      variants: {
        orderBy: { sortOrder: "asc" },
        include: {
          extraPrices: { include: { extra: true }, orderBy: { extra: { name: "asc" } } },
          choiceGroups: { orderBy: { sortOrder: "asc" }, include: { options: { orderBy: { sortOrder: "asc" } } } },
        },
      },
    },
  });
  if (!product) throw new HttpError(404, "Produkt nicht gefunden.", "NOT_FOUND");
  return {
    id: product.id,
    name: product.name,
    variants: product.variants.map((variant) => ({
      id: variant.id,
      label: variant.label,
      detail: variant.detail,
      priceCents: variant.priceCents,
      choiceGroups: variant.choiceGroups.map((group) => ({
        id: group.id,
        name: group.name,
        required: group.required,
        options: group.options.map((option) => ({ id: option.id, label: option.label, priceCents: option.priceCents })),
      })),
      extras: variant.extraPrices.map((price) => ({ id: price.extraId, name: price.extra.name, priceCents: price.priceCents })),
    })),
  };
}
