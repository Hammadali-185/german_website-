import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/import-customer-xls.mjs <customers.jsonl>");
  process.exit(1);
}

const env = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
const databaseUrl = env.match(/^DATABASE_URL=(.*)$/m)?.[1]?.trim();
const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });

function chunk(items, size) {
  const batches = [];
  for (let index = 0; index < items.length; index += size) batches.push(items.slice(index, index + size));
  return batches;
}

function normStreet(value) {
  return value
    .toLowerCase()
    .replaceAll("ä", "ae")
    .replaceAll("ö", "oe")
    .replaceAll("ü", "ue")
    .replaceAll("ß", "ss")
    .replaceAll("straße", "str")
    .replaceAll("strasse", "str")
    .replace(/[^a-z0-9]/g, "");
}

function sameStreet(left, right) {
  const a = normStreet(left);
  const b = normStreet(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
  return longer.startsWith(shorter) && /^\d+[a-z]?$/.test(longer.slice(shorter.length));
}

const rows = readFileSync(file, "utf8")
  .split(/\n/)
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const byPhone = new Map();
const noPhone = [];
for (const row of rows) {
  if (!row.phoneKey) {
    noPhone.push(row);
    continue;
  }
  const current = byPhone.get(row.phoneKey);
  if (!current) {
    byPhone.set(row.phoneKey, row);
    continue;
  }
  if (!current.postalCode && row.postalCode) current.postalCode = row.postalCode;
  if (!current.extra && row.extra) current.extra = row.extra;
  if (current.firstName === "Kunde" && row.firstName !== "Kunde") {
    current.firstName = row.firstName;
    current.lastName = row.lastName;
  }
}

let createdCustomers = 0;
let createdAddresses = 0;
let filledPostal = 0;
let filledNotes = 0;

try {
  const known = new Map();
  for (const keys of chunk([...byPhone.keys()], 1000)) {
    const found = await prisma.customer.findMany({
      where: { phoneKey: { in: keys } },
      select: {
        id: true,
        phoneKey: true,
        addresses: { select: { id: true, street: true, postalCode: true, city: true, extra: true } },
      },
    });
    for (const customer of found) known.set(customer.phoneKey, customer);
  }

  const fresh = [];
  const newAddresses = [];
  const postalUpdates = [];
  const noteUpdates = [];

  for (const [phoneKey, row] of byPhone) {
    const customer = known.get(phoneKey);
    if (!customer) {
      fresh.push(row);
      continue;
    }
    const match = customer.addresses.find((address) => sameStreet(address.street, row.street));
    if (match) {
      if (!match.postalCode && row.postalCode) postalUpdates.push({ id: match.id, postalCode: row.postalCode });
      if (!match.extra && row.extra) noteUpdates.push({ id: match.id, extra: row.extra });
      continue;
    }
    if (row.street) {
      newAddresses.push({
        customerId: customer.id,
        street: row.street,
        houseNumber: row.houseNumber,
        postalCode: row.postalCode,
        city: row.city,
        extra: row.extra,
      });
    }
  }

  for (const batch of chunk(fresh, 500)) {
    const inserted = await prisma.customer.createManyAndReturn({
      data: batch.map((row) => ({
        firstName: row.firstName,
        lastName: row.lastName,
        phone: row.phone,
        phoneKey: row.phoneKey,
        email: "",
        emailKey: "",
      })),
      skipDuplicates: true,
    });
    createdCustomers += inserted.length;
    const ids = new Map(inserted.map((customer) => [customer.phoneKey, customer.id]));
    for (const row of batch) {
      const customerId = ids.get(row.phoneKey);
      if (!customerId || !row.street) continue;
      newAddresses.push({
        customerId,
        street: row.street,
        houseNumber: row.houseNumber,
        postalCode: row.postalCode,
        city: row.city,
        extra: row.extra,
      });
    }
  }

  for (const row of noPhone) {
    const already = await prisma.customer.findFirst({
      where: {
        phoneKey: null,
        firstName: row.firstName,
        lastName: row.lastName,
        addresses: row.street ? { some: { street: row.street, city: row.city } } : undefined,
      },
      select: { id: true },
    });
    if (already || !row.street) continue;
    await prisma.customer.create({
      data: {
        firstName: row.firstName,
        lastName: row.lastName,
        phone: row.phone,
        email: "",
        emailKey: "",
        addresses: {
          create: [{
            street: row.street,
            houseNumber: row.houseNumber,
            postalCode: row.postalCode,
            city: row.city,
            extra: row.extra,
          }],
        },
      },
    });
    createdCustomers += 1;
    createdAddresses += 1;
  }

  for (const batch of chunk(newAddresses, 1000)) {
    const result = await prisma.customerAddress.createMany({ data: batch });
    createdAddresses += result.count;
  }

  for (const batch of chunk(postalUpdates, 500)) {
    await prisma.$transaction(
      batch.map((item) => prisma.customerAddress.update({ where: { id: item.id }, data: { postalCode: item.postalCode } })),
    );
    filledPostal += batch.length;
  }
  for (const batch of chunk(noteUpdates, 500)) {
    await prisma.$transaction(
      batch.map((item) => prisma.customerAddress.update({ where: { id: item.id }, data: { extra: item.extra } })),
    );
    filledNotes += batch.length;
  }

  const [customers, addresses, withPostal] = await Promise.all([
    prisma.customer.count(),
    prisma.customerAddress.count(),
    prisma.customerAddress.count({ where: { postalCode: { not: "" } } }),
  ]);
  console.log(JSON.stringify({
    spreadsheetRows: rows.length,
    distinctPhones: byPhone.size,
    createdCustomers,
    createdAddresses,
    filledPostal,
    filledNotes,
    customers,
    addresses,
    withPostal,
  }));
} finally {
  await prisma.$disconnect();
}
