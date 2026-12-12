import { Prisma, type InvoiceKind, type PaymentStatus } from "@prisma/client";
import { publicShopName } from "@/lib/shop-name";
import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";
import { ensureInvoiceStorage } from "./invoice-schema";
import {
  BILLABLE_STATUSES,
  TAX_NOTE,
  berlinYear,
  creditPrefix,
  formatInvoiceNumber,
  itemDescription,
  parseOrderNumberQuery,
  paymentAmounts,
} from "./invoice-format";

const invoiceInclude = {
  items: { orderBy: { position: "asc" as const } },
  events: { orderBy: { createdAt: "asc" as const } },
} satisfies Prisma.InvoiceInclude;

type InvoiceRecord = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

const settingsSelect = {
  legalName: true,
  tradeName: true,
  street: true,
  postalCode: true,
  city: true,
  country: true,
  phone: true,
  email: true,
  vatId: true,
  taxNumber: true,
  logoUrl: true,
  prefix: true,
  footerText: true,
  paymentTerms: true,
  nextNumber: true,
  updatedAt: true,
} satisfies Prisma.InvoiceSettingsSelect;

function present(invoice: InvoiceRecord) {
  return invoice;
}

async function ensureSettings(tx: Prisma.TransactionClient) {
  await tx.invoiceSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default" },
  });
  const rows = await tx.$queryRaw<Array<{ nextNumber: number; prefix: string }>>`
    SELECT "nextNumber", "prefix" FROM "InvoiceSettings" WHERE "id" = 'default' FOR UPDATE
  `;
  const locked = rows[0];
  if (!locked) throw new HttpError(500, "Rechnungsnummernkreis fehlt.", "INVOICE_SEQUENCE");
  return locked;
}

async function businessSnapshot(tx: Prisma.TransactionClient) {
  const [settings, restaurant] = await Promise.all([
    tx.invoiceSettings.findUnique({ where: { id: "default" } }),
    tx.restaurant.findFirst(),
  ]);
  const pick = (configured: string | null | undefined, fallback: string | null | undefined) =>
    (configured ?? "").trim() || (fallback ?? "").trim();
  return {
    legalName: publicShopName(pick(settings?.legalName, restaurant?.legalName)),
    tradeName: publicShopName(pick(settings?.tradeName, restaurant?.tradeName || restaurant?.publicName)),
    street: pick(settings?.street, restaurant?.street),
    postalCode: pick(settings?.postalCode, restaurant?.postalCode),
    city: pick(settings?.city, restaurant?.city),
    country: pick(settings?.country, restaurant?.country) || "Deutschland",
    phone: pick(settings?.phone, restaurant?.phone),
    email: pick(settings?.email, restaurant?.email),
    website: restaurant?.website ?? "",
    vatId: (settings?.vatId ?? "").trim(),
    taxNumber: (settings?.taxNumber ?? "").trim(),
    logoUrl: pick(settings?.logoUrl, restaurant?.logo),
    footerText: settings?.footerText ?? "",
    paymentTerms: settings?.paymentTerms || "Zahlbar bei Übergabe, sofern nicht anders angegeben.",
  };
}

function paymentSnapshot(totalCents: number, payment: { method: string; status: PaymentStatus; paidAt: Date | null }) {
  const amounts = paymentAmounts(totalCents, payment.status);
  return {
    method: payment.method,
    status: payment.status,
    paidAt: payment.paidAt ? payment.paidAt.toISOString() : null,
    amountPaidCents: amounts.amountPaidCents,
    balanceCents: amounts.balanceCents,
  };
}

async function allocateNumber(tx: Prisma.TransactionClient, kind: InvoiceKind) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const locked = await ensureSettings(tx);
    const sequence = locked.nextNumber;
    const prefix = kind === "CREDIT_NOTE" ? creditPrefix(locked.prefix) : locked.prefix;
    const number = formatInvoiceNumber(prefix, berlinYear(), sequence);
    await tx.invoiceSettings.update({ where: { id: "default" }, data: { nextNumber: sequence + 1 } });
    const taken = await tx.invoice.findUnique({ where: { number }, select: { id: true } });
    if (!taken) return { sequence, number };
  }
  throw new HttpError(409, "Rechnungsnummer konnte nicht vergeben werden.", "INVOICE_NUMBER");
}

const orderForInvoice = {
  items: { orderBy: { id: "asc" as const } },
  payment: true,
} satisfies Prisma.OrderInclude;

export async function issueInvoiceForOrder(orderId: string, options?: { allowPending?: boolean }) {
  await ensureInvoiceStorage();
  const existing = await prisma.invoice.findUnique({
    where: { orderId_kind: { orderId, kind: "INVOICE" } },
    include: invoiceInclude,
  });
  if (existing) return present(existing);

  try {
    const created = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId }, include: orderForInvoice });
      if (!order) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
      const allowed: readonly string[] = options?.allowPending ? ["PENDING", ...BILLABLE_STATUSES] : BILLABLE_STATUSES;
      if (!allowed.includes(order.status)) {
        throw new HttpError(409, "Für diese Bestellung kann noch keine Rechnung ausgestellt werden.", "INVOICE_STAGE");
      }
      if (!order.payment) throw new HttpError(409, "Der Bestellung fehlt eine Zahlung.", "PAYMENT");
      const again = await tx.invoice.findUnique({ where: { orderId_kind: { orderId, kind: "INVOICE" } } });
      if (again) return again.id;

      const { sequence, number } = await allocateNumber(tx, "INVOICE");
      const business = await businessSnapshot(tx);
      const amounts = paymentAmounts(order.totalCents, order.payment.status);
      const invoice = await tx.invoice.create({
        data: {
          number,
          kind: "INVOICE",
          status: "ISSUED",
          sequence,
          orderId: order.id,
          orderPublicNumber: order.publicNumber,
          customerName: `${order.customerFirstName} ${order.customerLastName}`.trim(),
          customerEmail: order.customerEmail ?? "",
          paymentMethod: order.payment.method,
          paymentStatus: order.payment.status,
          totalCents: order.totalCents,
          businessJson: business,
          customerJson: {
            firstName: order.customerFirstName,
            lastName: order.customerLastName,
            email: order.customerEmail ?? "",
            phone: order.customerPhone,
            street: order.street,
            postalCode: order.postalCode,
            city: order.city,
            fulfillment: order.fulfillment,
            notes: order.notes,
          },
          totalsJson: {
            subtotalCents: order.subtotalCents,
            originalSubtotalCents: order.subtotalCents + order.productDiscountCents,
            productDiscountCents: order.productDiscountCents,
            discountCents: order.discountCents,
            couponCode: order.couponCode,
            couponSummary: order.couponSummary,
            deliveryFeeCents: order.deliveryFeeCents,
            totalCents: order.totalCents,
            amountPaidCents: amounts.amountPaidCents,
            balanceCents: amounts.balanceCents,
          },
          paymentJson: paymentSnapshot(order.totalCents, order.payment),
          taxNote: TAX_NOTE,
          items: {
            create: order.items.map((item, index) => ({
              position: index + 1,
              sku: item.sku,
              description: itemDescription(item),
              quantity: item.quantity,
              unitPriceCents: item.unitPriceCents,
              lineTotalCents: item.lineTotalCents,
            })),
          },
          events: { create: { type: "ISSUED", detail: `Rechnung ${number} ausgestellt.` } },
        },
      });
      return invoice.id;
    });
    const invoice = await prisma.invoice.findUnique({ where: { id: created }, include: invoiceInclude });
    if (!invoice) throw new HttpError(500, "Rechnung konnte nicht gelesen werden.", "INVOICE");
    return present(invoice);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const raced = await prisma.invoice.findUnique({
        where: { orderId_kind: { orderId, kind: "INVOICE" } },
        include: invoiceInclude,
      });
      if (raced) return present(raced);
    }
    throw error;
  }
}

export async function creditInvoiceForOrder(orderId: string) {
  await ensureInvoiceStorage();
  const original = await prisma.invoice.findUnique({
    where: { orderId_kind: { orderId, kind: "INVOICE" } },
    include: invoiceInclude,
  });
  if (!original) return null;
  const existing = await prisma.invoice.findUnique({
    where: { orderId_kind: { orderId, kind: "CREDIT_NOTE" } },
    include: invoiceInclude,
  });
  if (existing) return present(existing);

  try {
    const created = await prisma.$transaction(async (tx) => {
      const again = await tx.invoice.findUnique({ where: { orderId_kind: { orderId, kind: "CREDIT_NOTE" } } });
      if (again) return again.id;
      const source = await tx.invoice.findUnique({ where: { id: original.id }, include: { items: true } });
      if (!source) return null;
      const { sequence, number } = await allocateNumber(tx, "CREDIT_NOTE");
      const totals = source.totalsJson as {
        subtotalCents: number;
        originalSubtotalCents?: number;
        productDiscountCents?: number;
        discountCents: number;
        deliveryFeeCents: number;
        totalCents: number;
        couponCode?: string | null;
        couponSummary?: string | null;
      };
      if (source.status !== "CANCELLED") {
        await tx.invoice.update({ where: { id: source.id }, data: { status: "CANCELLED" } });
        await tx.invoiceEvent.create({
          data: { invoiceId: source.id, type: "CANCELLED", detail: `Storno durch Gutschrift ${number}.` },
        });
      }
      const credit = await tx.invoice.create({
        data: {
          number,
          kind: "CREDIT_NOTE",
          status: "ISSUED",
          sequence,
          orderId: source.orderId,
          orderPublicNumber: source.orderPublicNumber,
          relatedInvoiceId: source.id,
          customerName: source.customerName,
          customerEmail: source.customerEmail,
          paymentMethod: source.paymentMethod,
          paymentStatus: source.paymentStatus,
          totalCents: -source.totalCents,
          businessJson: source.businessJson as Prisma.InputJsonValue,
          customerJson: source.customerJson as Prisma.InputJsonValue,
          totalsJson: {
            subtotalCents: -totals.subtotalCents,
            originalSubtotalCents: totals.originalSubtotalCents == null ? undefined : -totals.originalSubtotalCents,
            productDiscountCents: -(totals.productDiscountCents ?? 0),
            discountCents: -totals.discountCents,
            couponCode: totals.couponCode ?? null,
            couponSummary: totals.couponSummary ?? null,
            deliveryFeeCents: -totals.deliveryFeeCents,
            totalCents: -totals.totalCents,
            amountPaidCents: 0,
            balanceCents: -totals.totalCents,
          },
          paymentJson: source.paymentJson as Prisma.InputJsonValue,
          taxNote: source.taxNote,
          items: {
            create: source.items.map((item) => ({
              position: item.position,
              sku: item.sku,
              description: item.description,
              quantity: item.quantity,
              unitPriceCents: -item.unitPriceCents,
              lineTotalCents: -item.lineTotalCents,
            })),
          },
          events: { create: { type: "CREDIT_NOTE", detail: `Gutschrift zu ${source.number}.` } },
        },
      });
      return credit.id;
    });
    if (!created) return null;
    return prisma.invoice.findUnique({ where: { id: created }, include: invoiceInclude });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return prisma.invoice.findUnique({
        where: { orderId_kind: { orderId, kind: "CREDIT_NOTE" } },
        include: invoiceInclude,
      });
    }
    throw error;
  }
}

export async function syncInvoicePayment(orderId: string) {
  await ensureInvoiceStorage();
  const invoice = await prisma.invoice.findUnique({ where: { orderId_kind: { orderId, kind: "INVOICE" } } });
  if (!invoice) return null;
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { payment: true } });
  if (!order?.payment) return null;
  if (invoice.paymentStatus === order.payment.status && invoice.paymentMethod === order.payment.method) return invoice;
  const amounts = paymentAmounts(invoice.totalCents, order.payment.status);
  const totals = invoice.totalsJson as Record<string, unknown>;
  return prisma.invoice.update({
    where: { id: invoice.id },
    data: {
      paymentMethod: order.payment.method,
      paymentStatus: order.payment.status,
      paymentJson: paymentSnapshot(invoice.totalCents, order.payment),
      totalsJson: { ...totals, amountPaidCents: amounts.amountPaidCents, balanceCents: amounts.balanceCents },
      events: { create: { type: "PAYMENT", detail: `Zahlungsstatus ${order.payment.status}.` } },
    },
    include: invoiceInclude,
  });
}

export async function getInvoice(id: string) {
  await ensureInvoiceStorage();
  const invoice = await prisma.invoice.findUnique({ where: { id }, include: invoiceInclude });
  if (!invoice) throw new HttpError(404, "Rechnung nicht gefunden.", "NOT_FOUND");
  return invoice;
}

const listQuery = {
  q: "",
  paymentStatus: "" as "" | PaymentStatus,
  paymentMethod: "" as "" | "CASH" | "PAYPAL" | "CARD" | "SOFORT",
  invoiceStatus: "" as "" | "ISSUED" | "CANCELLED",
  kind: "" as "" | InvoiceKind,
  from: "",
  to: "",
  sort: "newest" as "newest" | "oldest" | "total" | "number" | "customer",
  page: 1,
  pageSize: 20,
};

export async function listInvoices(query: Partial<typeof listQuery> & { page: number; pageSize: number }) {
  await ensureInvoiceStorage();
  const where: Prisma.InvoiceWhereInput = {};
  if (query.paymentStatus) where.paymentStatus = query.paymentStatus;
  if (query.paymentMethod) where.paymentMethod = query.paymentMethod;
  if (query.invoiceStatus) where.status = query.invoiceStatus;
  if (query.kind) where.kind = query.kind;
  if (query.from || query.to) {
    where.issuedAt = {};
    if (query.from) where.issuedAt.gte = new Date(query.from);
    if (query.to) {
      const end = new Date(query.to);
      if (query.to.length <= 10) end.setUTCHours(23, 59, 59, 999);
      where.issuedAt.lte = end;
    }
  }
  const q = (query.q ?? "").trim();
  if (q) {
    const publicNumber = parseOrderNumberQuery(q);
    where.OR = [
      { number: { contains: q, mode: "insensitive" } },
      { customerName: { contains: q, mode: "insensitive" } },
      { customerEmail: { contains: q, mode: "insensitive" } },
      ...(publicNumber ? [{ orderPublicNumber: publicNumber }] : []),
    ];
  }
  const orderBy: Prisma.InvoiceOrderByWithRelationInput =
    query.sort === "oldest"
      ? { issuedAt: "asc" }
      : query.sort === "total"
        ? { totalCents: "desc" }
        : query.sort === "number"
          ? { number: "asc" }
          : query.sort === "customer"
            ? { customerName: "asc" }
            : { issuedAt: "desc" };
  const [total, items] = await Promise.all([
    prisma.invoice.count({ where }),
    prisma.invoice.findMany({
      where,
      orderBy,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: invoiceInclude,
    }),
  ]);
  return { items, total, page: query.page, pageSize: query.pageSize };
}

export async function getInvoiceSettings() {
  await ensureInvoiceStorage();
  const settings = await prisma.invoiceSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default" },
    select: settingsSelect,
  });
  const restaurant = await prisma.restaurant.findFirst({
    select: { legalName: true, tradeName: true, publicName: true, street: true, postalCode: true, city: true, country: true, phone: true, email: true, logo: true },
  });
  return {
    settings: {
      ...settings,
      legalName: publicShopName(settings.legalName),
      tradeName: publicShopName(settings.tradeName),
    },
    restaurantDefaults: restaurant
      ? {
          ...restaurant,
          legalName: publicShopName(restaurant.legalName),
          tradeName: publicShopName(restaurant.tradeName),
          publicName: publicShopName(restaurant.publicName),
        }
      : restaurant,
  };
}

export async function updateInvoiceSettings(input: {
  legalName: string;
  tradeName: string;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  phone: string;
  email: string;
  vatId: string;
  taxNumber: string;
  logoUrl: string;
  prefix: string;
  footerText: string;
  paymentTerms: string;
}) {
  await ensureInvoiceStorage();
  const current = await prisma.invoiceSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default" },
  });
  const prefix = input.prefix.replace(/[^A-Za-z0-9-]/g, "").slice(0, 12) || "RE";
  return prisma.invoiceSettings.update({
    where: { id: current.id },
    data: {
      ...input,
      legalName: publicShopName(input.legalName),
      tradeName: publicShopName(input.tradeName),
      prefix,
      email: input.email.trim(),
      vatId: input.vatId.trim(),
      taxNumber: input.taxNumber.trim(),
    },
    select: settingsSelect,
  });
}

export async function issueInvoiceByReference(reference: string) {
  const publicNumber = parseOrderNumberQuery(reference);
  const order = publicNumber
    ? await prisma.order.findUnique({ where: { publicNumber } })
    : await prisma.order.findUnique({ where: { id: reference.trim() } });
  if (!order) throw new HttpError(404, "Bestellung nicht gefunden.", "NOT_FOUND");
  return issueInvoiceForOrder(order.id);
}
