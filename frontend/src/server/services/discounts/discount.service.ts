import { Prisma } from "@prisma/client";
import { activeDiscountPercent, discountBaseCents, discountScheduleStatus, resolveProductImage } from "@pizzablitz/shared";
import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";
import { ensureDiscountStorage } from "./discount-schema";

export const DISCOUNT_PRESETS = [5, 10, 15, 20, 25, 30, 40, 50] as const;

export type DiscountFilters = {
  q?: string;
  categoryId?: string;
  status?: "" | "active" | "none" | "scheduled" | "expired";
  percent?: number | null;
};

function assertPercent(percent: number | null) {
  if (percent === null) return;
  if (!Number.isInteger(percent) || percent <= 0 || percent >= 100) {
    throw new HttpError(400, "Der Rabatt muss größer als 0 % und kleiner als 100 % sein.", "DISCOUNT");
  }
}

function parseWindow(startsAt?: string | null, endsAt?: string | null) {
  const discountStartsAt = startsAt ? new Date(startsAt) : null;
  const discountEndsAt = endsAt ? new Date(endsAt) : null;
  if (discountStartsAt && Number.isNaN(discountStartsAt.getTime())) {
    throw new HttpError(400, "Das Startdatum ist ungültig.", "DISCOUNT");
  }
  if (discountEndsAt && Number.isNaN(discountEndsAt.getTime())) {
    throw new HttpError(400, "Das Enddatum ist ungültig.", "DISCOUNT");
  }
  if (discountStartsAt && discountEndsAt && discountEndsAt.getTime() <= discountStartsAt.getTime()) {
    throw new HttpError(400, "Das Ende muss nach dem Start liegen.", "DISCOUNT");
  }
  return { discountStartsAt, discountEndsAt };
}

export function discountWhere(filters: DiscountFilters, now = new Date()): Prisma.ProductWhereInput {
  const where: Prisma.ProductWhereInput = {};
  const and: Prisma.ProductWhereInput[] = [];
  if (filters.categoryId) where.categoryId = filters.categoryId;
  const q = filters.q?.trim();
  if (q) {
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { sku: { contains: q, mode: "insensitive" } },
    ];
  }
  if (filters.percent) and.push({ discountPercent: filters.percent });
  if (filters.status === "none") and.push({ OR: [{ discountPercent: null }, { discountPercent: { lte: 0 } }] });
  if (filters.status === "scheduled") {
    and.push({ discountPercent: { gt: 0 } }, { discountStartsAt: { gt: now } });
  }
  if (filters.status === "expired") {
    and.push({ discountPercent: { gt: 0 } }, { discountEndsAt: { lte: now } });
  }
  if (filters.status === "active") {
    and.push(
      { discountPercent: { gt: 0 } },
      { OR: [{ discountStartsAt: null }, { discountStartsAt: { lte: now } }] },
      { OR: [{ discountEndsAt: null }, { discountEndsAt: { gt: now } }] },
    );
  }
  if (and.length) where.AND = and;
  return where;
}

const productListInclude = {
  category: true,
  variants: { orderBy: { sortOrder: "asc" as const } },
} satisfies Prisma.ProductInclude;

function presentAdminProduct(product: Prisma.ProductGetPayload<{ include: typeof productListInclude }>, now = new Date()) {
  const status = discountScheduleStatus(product, now);
  const activePercent = activeDiscountPercent(product, now);
  const prices = product.variants.map((variant) => variant.priceCents);
  const originalCents = prices.length ? Math.min(...prices) : 0;
  const saleCents = discountBaseCents(originalCents, activePercent);
  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    image:
      resolveProductImage({
        sku: product.sku,
        name: product.name,
        description: product.description,
        categorySlug: product.category.slug,
        isOffer: product.isOffer,
        storedImage: product.image,
      }) ?? product.category.image,
    categoryId: product.categoryId,
    categoryName: product.category.name,
    originalCents,
    priceCents: activePercent ? saleCents : originalCents,
    discountPercent: product.discountPercent,
    activePercent,
    status,
    startsAt: product.discountStartsAt?.toISOString() ?? null,
    endsAt: product.discountEndsAt?.toISOString() ?? null,
    variantCount: product.variants.length,
  };
}

async function refreshCatalog() {
  try {
    const { revalidateTag } = await import("next/cache");
    revalidateTag("catalog");
  } catch {
    // Unit tests have no Next.js cache.
  }
}

export async function discountOverview(filters: DiscountFilters, page: number, pageSize: number) {
  await ensureDiscountStorage();
  const now = new Date();
  const where = discountWhere(filters, now);
  const [total, items, products, active, scheduled, expired, none] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      include: productListInclude,
      orderBy: [{ category: { sortOrder: "asc" } }, { sortOrder: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.product.count(),
    prisma.product.count({ where: discountWhere({ status: "active" }, now) }),
    prisma.product.count({ where: discountWhere({ status: "scheduled" }, now) }),
    prisma.product.count({ where: discountWhere({ status: "expired" }, now) }),
    prisma.product.count({ where: discountWhere({ status: "none" }, now) }),
  ]);
  const categories = await prisma.category.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true } });
  return {
    items: items.map((product) => presentAdminProduct(product, now)),
    total,
    page,
    pageSize,
    summary: { products, active, scheduled, expired, none },
    categories,
    presets: DISCOUNT_PRESETS,
  };
}

function targetWhere(input: { productIds?: string[]; categoryId?: string; all?: boolean; matching?: boolean; filters?: DiscountFilters }) {
  if (input.all) return {};
  if (input.categoryId) return { categoryId: input.categoryId };
  if (input.matching) return discountWhere(input.filters ?? {});
  const ids = [...new Set(input.productIds ?? [])];
  if (!ids.length) throw new HttpError(400, "Keine Produkte ausgewählt.", "DISCOUNT");
  return { id: { in: ids } };
}

export async function previewDiscount(input: {
  productIds?: string[];
  categoryId?: string;
  all?: boolean;
  matching?: boolean;
  filters?: DiscountFilters;
  percent: number | null;
}) {
  await ensureDiscountStorage();
  assertPercent(input.percent);
  const where = targetWhere(input);
  const products = await prisma.product.findMany({
    where,
    include: productListInclude,
    orderBy: { name: "asc" },
    take: 8,
  });
  const count = await prisma.product.count({ where });
  const requested = input.productIds?.length ?? count;
  const missing = input.productIds && !input.all && !input.categoryId && !input.matching ? requested - count : 0;
  return {
    count,
    missing,
    percent: input.percent,
    samples: products.map((product) => {
      const originalCents = product.variants[0]?.priceCents ?? 0;
      const priceCents = input.percent ? discountBaseCents(originalCents, input.percent) : originalCents;
      return { id: product.id, name: product.name, originalCents, priceCents, percent: input.percent };
    }),
  };
}

export async function applyDiscount(input: {
  productIds?: string[];
  categoryId?: string;
  all?: boolean;
  matching?: boolean;
  filters?: DiscountFilters;
  percent: number | null;
  startsAt?: string | null;
  endsAt?: string | null;
}) {
  await ensureDiscountStorage();
  assertPercent(input.percent);
  const window = input.percent === null ? { discountStartsAt: null, discountEndsAt: null } : parseWindow(input.startsAt, input.endsAt);
  const where = targetWhere(input);
  const found = await prisma.product.findMany({ where, select: { id: true } });
  const foundIds = new Set(found.map((product) => product.id));
  const missing = (input.productIds ?? []).filter((id) => !input.all && !input.categoryId && !input.matching && !foundIds.has(id));
  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.product.updateMany({
      where: { id: { in: [...foundIds] } },
      data: { discountPercent: input.percent, ...window },
    });
    return result.count;
  });
  await refreshCatalog();
  return { updated, failed: missing, percent: input.percent };
}
