import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";

export type StaffProductHit = { id: string; sku: string; name: string; minPriceCents: number };

/** 102, 136a and 020 are menu numbers. A name search is anything else. */
export function menuNumberNeedles(raw: string) {
  const q = raw.trim();
  const match = q.match(/^0*(\d+)([a-zA-Z])?$/);
  if (!match?.[1] || q.length > 8) return null;
  const digits = String(Number(match[1]));
  const suffix = (match[2] ?? "").toLowerCase();
  const plain = `${digits}${suffix}`;
  const padded = `${digits.padStart(3, "0")}${suffix}`;
  return [...new Set([q.toLowerCase(), plain, padded])];
}

function letterSkus(needle: string) {
  return "abcdefghijklmnopqrstuvwxyz".split("").map((letter) => `${needle}${letter}`);
}

/** One dish whose number is complete. 136 waits when 136a also exists. */
export function exactMenuProduct<T extends { id: string; sku: string }>(query: string, products: T[]) {
  const needles = menuNumberNeedles(query);
  if (!needles) return null;
  const exact = products.filter((product) => needles.includes(product.sku.trim().toLowerCase()));
  if (exact.length !== 1 || !exact[0]) return null;
  const sibling = products.some((product) => {
    const sku = product.sku.trim().toLowerCase();
    return needles.some((needle) => sku.length === needle.length + 1 && sku.startsWith(needle));
  });
  return sibling ? null : exact[0];
}

function toHit(product: { id: string; sku: string; name: string; variants: Array<{ priceCents: number }> }): StaffProductHit {
  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    minPriceCents: product.variants.reduce((min, variant) => Math.min(min, variant.priceCents), product.variants[0]?.priceCents ?? 0),
  };
}

export async function searchStaffProducts(raw: string) {
  const q = raw.trim().slice(0, 80);
  const needles = menuNumberNeedles(q);
  if (!needles && q.length < 2) return { items: [] as StaffProductHit[], exactId: null as string | null };
  const products = await prisma.product.findMany({
    where: {
      available: true,
      OR: [
        ...(q.length >= 2
          ? [{ name: { contains: q, mode: "insensitive" as const } }, { sku: { contains: q, mode: "insensitive" as const } }]
          : []),
        ...(needles ?? []).flatMap((sku) => [
          { sku: { equals: sku, mode: "insensitive" as const } },
          ...letterSkus(sku).map((value) => ({ sku: { equals: value, mode: "insensitive" as const } })),
        ]),
      ],
    },
    select: { id: true, sku: true, name: true, variants: { select: { priceCents: true } } },
    orderBy: { name: "asc" },
    take: 40,
  });
  const exact = exactMenuProduct(q, products);
  const items = products
    .map(toHit)
    .sort((left, right) => Number(right.id === exact?.id) - Number(left.id === exact?.id) || left.sku.localeCompare(right.sku, "de", { numeric: true }))
    .slice(0, 8);
  return { items, exactId: exact?.id ?? null };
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
      includedExtraCount: variant.includedExtraCount,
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
