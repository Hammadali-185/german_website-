import { orderCode } from "@pizzablitz/shared";
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db/prisma";
import { HttpError } from "@/server/utils/http";
import { ensureOrderArchiveStorage } from "../orders/order-archive-schema.js";

type Db = Prisma.TransactionClient | typeof prisma;

/** Digits only, with a German national 0 rewritten to 49 so spacing and +49 match. */
export function normalizePhoneKey(raw: string | null | undefined) {
  let digits = (raw ?? "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `49${digits.slice(1)}`;
  return digits.length >= 6 ? digits : null;
}

export function normalizeEmailKey(raw: string | null | undefined) {
  const value = (raw ?? "").trim().toLowerCase();
  return value || null;
}

export type DirectoryInput = {
  firstName: string;
  lastName: string;
  phone: string;
  email?: string | null;
  userId?: string | null;
  street?: string;
  houseNumber?: string;
  postalCode?: string;
  city?: string;
  extra?: string;
  latitude?: number | null;
  longitude?: number | null;
};

/**
 * Finds or creates one directory customer.
 * The same phone with different spacing matches. A phone and an email that point at two
 * different people are not merged.
 * Existing name, phone, and email are left unchanged.
 */
export async function linkDirectoryCustomer(db: Db, input: DirectoryInput) {
  const phoneKey = normalizePhoneKey(input.phone);
  const emailKey = normalizeEmailKey(input.email);
  const byPhone = phoneKey ? await db.customer.findUnique({ where: { phoneKey } }) : null;
  const byEmail = emailKey ? await db.customer.findFirst({ where: { emailKey } }) : null;

  let customer = byPhone;
  if (!customer && byEmail && (!phoneKey || !byEmail.phoneKey || byEmail.phoneKey === phoneKey)) {
    customer = byEmail;
    if (!byEmail.phoneKey && phoneKey) {
      customer = await db.customer.update({
        where: { id: byEmail.id },
        data: { phone: input.phone.trim(), phoneKey },
      });
    }
  }

  if (!customer) {
    let userId = input.userId ?? null;
    if (userId) {
      const taken = await db.customer.findUnique({ where: { userId } });
      if (taken) userId = null;
    }
    customer = await db.customer.create({
      data: {
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        phone: input.phone.trim(),
        phoneKey,
        email: emailKey ?? "",
        emailKey: emailKey ?? "",
        userId,
      },
    });
  } else if (input.userId && !customer.userId) {
    const taken = await db.customer.findUnique({ where: { userId: input.userId } });
    if (!taken) {
      customer = await db.customer.update({ where: { id: customer.id }, data: { userId: input.userId } });
    }
  }

  const street = (input.street ?? "").trim();
  if (street) {
    const houseNumber = (input.houseNumber ?? "").trim();
    const postalCode = (input.postalCode ?? "").trim();
    const existing = await db.customerAddress.findFirst({
      where: {
        customerId: customer.id,
        street: { equals: street, mode: "insensitive" },
        houseNumber: { equals: houseNumber, mode: "insensitive" },
        postalCode,
      },
    });
    if (!existing) {
      await db.customerAddress.create({
        data: {
          customerId: customer.id,
          street,
          houseNumber,
          postalCode,
          city: (input.city ?? "").trim(),
          extra: (input.extra ?? "").trim(),
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
        },
      });
    }
  }

  return customer;
}

export async function rememberOrderCustomer(orderId: string, input: DirectoryInput) {
  await ensureOrderArchiveStorage();
  try {
    const customer = await linkDirectoryCustomer(prisma, input);
    await prisma.order.update({ where: { id: orderId }, data: { customerId: customer.id } });
    return customer;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const phoneKey = normalizePhoneKey(input.phone);
      const customer = phoneKey ? await prisma.customer.findUnique({ where: { phoneKey } }) : null;
      if (customer) {
        await prisma.order.update({ where: { id: orderId }, data: { customerId: customer.id } });
        return customer;
      }
    }
    console.warn("[directory] customer link", error instanceof Error ? error.message : "failed");
    return null;
  }
}

/** Links recent orders that were saved before the directory existed. Bounded so a search stays fast. */
export async function backfillDirectory(limit = 40) {
  await ensureOrderArchiveStorage();
  const orders = await prisma.order.findMany({
    where: { customerId: null, NOT: { customerPhone: "" } },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      userId: true,
      customerFirstName: true,
      customerLastName: true,
      customerPhone: true,
      customerEmail: true,
      street: true,
      postalCode: true,
      city: true,
      latitude: true,
      longitude: true,
      fulfillment: true,
    },
  });
  for (const order of orders) {
    await rememberOrderCustomer(order.id, {
      firstName: order.customerFirstName,
      lastName: order.customerLastName,
      phone: order.customerPhone,
      email: order.customerEmail,
      userId: order.userId,
      street: order.fulfillment === "DELIVERY" ? order.street : "",
      postalCode: order.fulfillment === "DELIVERY" ? order.postalCode : "",
      city: order.fulfillment === "DELIVERY" ? order.city : "",
      latitude: order.latitude,
      longitude: order.longitude,
    });
  }
}

export async function searchDirectory(raw: string) {
  const q = raw.trim().slice(0, 80);
  if (q.length < 2) return [];
  await backfillDirectory();
  const digits = normalizePhoneKey(q) ?? q.replace(/\D/g, "");
  const customers = await prisma.customer.findMany({
    where: {
      OR: [
        { firstName: { contains: q, mode: "insensitive" } },
        { lastName: { contains: q, mode: "insensitive" } },
        { email: { contains: q, mode: "insensitive" } },
        ...(digits.length >= 2 ? [{ phoneKey: { contains: digits } }, { phone: { contains: digits } }] : []),
        { addresses: { some: { OR: [{ street: { contains: q, mode: "insensitive" } }, { postalCode: { startsWith: q } }, { city: { contains: q, mode: "insensitive" } }] } } },
      ],
    },
    include: { addresses: { orderBy: { updatedAt: "desc" }, take: 5 } },
    orderBy: { updatedAt: "desc" },
    take: 8,
  });
  return customers.map((customer) => ({
    id: customer.id,
    firstName: customer.firstName,
    lastName: customer.lastName,
    phone: customer.phone,
    email: customer.email,
    addresses: customer.addresses,
  }));
}

export async function searchDirectoryAddresses(raw: string) {
  const q = raw.trim().slice(0, 80);
  if (q.length < 2) return [];
  await ensureOrderArchiveStorage();
  const like = `%${q.replace(/[%_]/g, "")}%`;
  const rows = await prisma.$queryRaw<Array<{
    street: string;
    houseNumber: string;
    postalCode: string;
    city: string;
    extra: string;
    latitude: number | null;
    longitude: number | null;
    orders: number;
    customerId: string | null;
    customerFirstName: string | null;
    customerLastName: string | null;
    customerPhone: string | null;
  }>>`
    SELECT a.street, a."houseNumber", a."postalCode", a.city, a.extra, a.latitude, a.longitude,
      COUNT(DISTINCT o.id)::int AS orders,
      c.id AS "customerId", c."firstName" AS "customerFirstName", c."lastName" AS "customerLastName", c.phone AS "customerPhone"
    FROM "CustomerAddress" a
    JOIN "Customer" c ON c.id = a."customerId"
    LEFT JOIN "Order" o ON o."customerId" = c.id
      AND lower(o.street) = lower(trim(a.street || ' ' || a."houseNumber"))
    WHERE a.street ILIKE ${like} OR a."postalCode" ILIKE ${like} OR a.city ILIKE ${like}
    GROUP BY a.id, c.id
    ORDER BY COUNT(DISTINCT o.id) DESC, a."updatedAt" DESC
    LIMIT 8
  `;
  const grouped = new Map<string, {
    street: string;
    houseNumber: string;
    postalCode: string;
    city: string;
    extra: string;
    latitude: number | null;
    longitude: number | null;
    orders: number;
    customers: Array<{ id: string; firstName: string; lastName: string; phone: string }>;
  }>();
  for (const row of rows) {
    const key = `${row.street}|${row.houseNumber}|${row.postalCode}|${row.city}`.toLowerCase();
    const current = grouped.get(key) ?? {
      street: row.street,
      houseNumber: row.houseNumber,
      postalCode: row.postalCode,
      city: row.city,
      extra: row.extra,
      latitude: row.latitude,
      longitude: row.longitude,
      orders: 0,
      customers: [],
    };
    current.orders += Number(row.orders ?? 0);
    if (row.customerId && !current.customers.some((customer) => customer.id === row.customerId)) {
      current.customers.push({
        id: row.customerId,
        firstName: row.customerFirstName ?? "",
        lastName: row.customerLastName ?? "",
        phone: row.customerPhone ?? "",
      });
    }
    grouped.set(key, current);
  }
  return [...grouped.values()];
}

export async function updateDirectoryCustomer(id: string, input: { firstName: string; lastName: string; phone: string; email?: string | null }) {
  await ensureOrderArchiveStorage();
  const existing = await prisma.customer.findUnique({ where: { id } });
  if (!existing) throw new HttpError(404, "Kunde nicht gefunden.", "NOT_FOUND");
  const phoneKey = normalizePhoneKey(input.phone);
  const emailKey = normalizeEmailKey(input.email);
  if (phoneKey) {
    const other = await prisma.customer.findUnique({ where: { phoneKey } });
    if (other && other.id !== id) throw new HttpError(409, "Diese Telefonnummer gehört bereits zu einem anderen Kunden.", "DUPLICATE");
  }
  return prisma.customer.update({
    where: { id },
    data: {
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      phone: input.phone.trim(),
      phoneKey,
      email: emailKey ?? "",
      emailKey: emailKey ?? "",
    },
    include: { addresses: { orderBy: { updatedAt: "desc" }, take: 8 } },
  });
}

export async function directoryHistory(id: string) {
  await ensureOrderArchiveStorage();
  const customer = await prisma.customer.findUnique({ where: { id } });
  if (!customer) throw new HttpError(404, "Kunde nicht gefunden.", "NOT_FOUND");
  const orders = await prisma.order.findMany({
    where: { customerId: id },
    include: {
      items: true,
      payment: true,
      statusEvents: { orderBy: { createdAt: "asc" } },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return {
    customer,
    orders: orders.map(({ trackingTokenHash: _token, ...order }) => ({
      ...order,
      orderCode: orderCode(order.publicNumber),
    })),
  };
}
