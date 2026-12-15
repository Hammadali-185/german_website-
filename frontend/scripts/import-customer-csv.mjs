import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const csvPath = process.argv[2];
if (!csvPath) {
  console.error("Usage: node scripts/import-customer-csv.mjs <file.csv>");
  process.exit(1);
}

const env = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
const databaseUrl = env.match(/^DATABASE_URL=(.*)$/m)?.[1]?.trim();
if (!databaseUrl) {
  console.error("DATABASE_URL is missing from .env.local");
  process.exit(1);
}

const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });

function parseSemicolonCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === ";") {
      row.push(field);
      field = "";
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      field = "";
      continue;
    }
    field += char;
  }
  if (field || row.length) {
    row.push(field);
    if (row.some((cell) => cell.trim())) rows.push(row);
  }
  return rows;
}

function displayPhone(raw) {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (!digits || digits === "0") return "";
  if (digits.startsWith("00")) return `0${digits.slice(4)}`;
  if (digits.startsWith("49") && digits.length >= 11) return `0${digits.slice(2)}`;
  if (digits.startsWith("0")) return digits;
  return `0${digits}`;
}

function phoneKeyOf(raw) {
  let digits = displayPhone(raw).replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `49${digits.slice(1)}`;
  return digits.length >= 6 ? digits : null;
}

function splitPerson(raw) {
  const name = raw.trim();
  if (!name || name === "0") return { firstName: "Kunde", lastName: "—" };
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { firstName: parts[0] ?? "Kunde", lastName: "—" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

function splitStreet(raw) {
  const text = raw.trim();
  const match = text.match(/^(.*\p{L}.*?)\s+(\d+\s*[a-zA-Z]?(?:\s*[-\/]\s*\d+\s*[a-zA-Z]?)?)$/u);
  if (!match?.[1] || !match[2]) return { street: text, houseNumber: "" };
  return {
    street: text,
    houseNumber: match[2].replace(/\s+/g, ""),
  };
}

function postalAndExtra(raw) {
  const value = raw.trim();
  if (!value || value === "0") return { postalCode: "", extra: "" };
  if (/^\d{4,5}$/.test(value)) return { postalCode: value, extra: "" };
  return { postalCode: "", extra: value };
}

function addressKey(address) {
  return [address.street, address.houseNumber, address.postalCode, address.city].join("|").toLowerCase();
}

function chunk(items, size) {
  const batches = [];
  for (let index = 0; index < items.length; index += size) batches.push(items.slice(index, index + size));
  return batches;
}

const text = readFileSync(csvPath).toString("latin1");
const [header, ...records] = parseSemicolonCsv(text);
if (!header || header[0]?.trim().toUpperCase() !== "NAME") {
  console.error("The file does not start with NAME;ADRESS;PLZ;Ort;Telefon");
  process.exit(1);
}

const grouped = new Map();
let skipped = 0;
for (const record of records) {
  const [name = "", address = "", plz = "", city = "", phone = ""] = record;
  const person = splitPerson(name);
  const street = splitStreet(address);
  const place = postalAndExtra(plz);
  const shownPhone = displayPhone(phone);
  const phoneKey = phoneKeyOf(shownPhone);
  if (!street.street && !shownPhone && person.firstName === "Kunde") {
    skipped += 1;
    continue;
  }
  const key = phoneKey ?? `row:${grouped.size}:${person.firstName}:${street.street}`;
  const current = grouped.get(key) ?? {
    firstName: person.firstName,
    lastName: person.lastName,
    phone: shownPhone,
    phoneKey,
    addresses: new Map(),
  };
  if (current.firstName === "Kunde" && person.firstName !== "Kunde") {
    current.firstName = person.firstName;
    current.lastName = person.lastName;
  }
  if (!current.phone && shownPhone) current.phone = shownPhone;
  if (street.street) {
    const saved = {
      street: street.street,
      houseNumber: street.houseNumber,
      postalCode: place.postalCode,
      city: city.trim(),
      extra: place.extra,
    };
    current.addresses.set(addressKey(saved), saved);
  }
  grouped.set(key, current);
}

const people = [...grouped.values()];
const withPhone = people.filter((person) => person.phoneKey);
const withoutPhone = people.filter((person) => !person.phoneKey);

let createdCustomers = 0;
let createdAddresses = 0;
let existingCustomers = 0;

try {
  const known = new Map();
  for (const keys of chunk(withPhone.map((person) => person.phoneKey), 1000)) {
    const found = await prisma.customer.findMany({
      where: { phoneKey: { in: keys } },
      select: { id: true, phoneKey: true, firstName: true },
    });
    for (const customer of found) known.set(customer.phoneKey, customer);
  }

  const fresh = [];
  const addressRows = [];
  for (const person of withPhone) {
    const customer = known.get(person.phoneKey);
    if (!customer) {
      fresh.push(person);
      continue;
    }
    existingCustomers += 1;
    if (customer.firstName === "Kunde" && person.firstName !== "Kunde") {
      await prisma.customer.update({
        where: { id: customer.id },
        data: { firstName: person.firstName, lastName: person.lastName, phone: person.phone },
      });
    }
    for (const address of person.addresses.values()) addressRows.push({ customerId: customer.id, ...address });
  }

  for (const batch of chunk(fresh, 500)) {
    const inserted = await prisma.customer.createManyAndReturn({
      data: batch.map((person) => ({
        firstName: person.firstName,
        lastName: person.lastName,
        phone: person.phone,
        phoneKey: person.phoneKey,
        email: "",
        emailKey: "",
      })),
      skipDuplicates: true,
    });
    createdCustomers += inserted.length;
    const byKey = new Map(inserted.map((customer) => [customer.phoneKey, customer.id]));
    for (const person of batch) {
      const customerId = byKey.get(person.phoneKey);
      if (!customerId) continue;
      for (const address of person.addresses.values()) addressRows.push({ customerId, ...address });
    }
  }

  for (const person of withoutPhone) {
    const street = [...person.addresses.values()][0];
    const already = await prisma.customer.findFirst({
      where: {
        phoneKey: null,
        firstName: person.firstName,
        lastName: person.lastName,
        ...(street ? { addresses: { some: { street: street.street, city: street.city } } } : {}),
      },
      select: { id: true },
    });
    if (already) {
      existingCustomers += 1;
      continue;
    }
    const inserted = await prisma.customer.create({
      data: {
        firstName: person.firstName,
        lastName: person.lastName,
        phone: person.phone,
        email: "",
        emailKey: "",
        addresses: { create: [...person.addresses.values()] },
      },
      select: { id: true, addresses: { select: { id: true } } },
    });
    createdCustomers += 1;
    createdAddresses += inserted.addresses.length;
  }

  const existingAddressKeys = new Set();
  const customerIds = [...new Set(addressRows.map((row) => row.customerId))];
  for (const ids of chunk(customerIds, 1000)) {
    const saved = await prisma.customerAddress.findMany({
      where: { customerId: { in: ids } },
      select: { customerId: true, street: true, houseNumber: true, postalCode: true, city: true },
    });
    for (const address of saved) existingAddressKeys.add(`${address.customerId}|${addressKey(address)}`);
  }

  const pending = addressRows.filter((row) => !existingAddressKeys.has(`${row.customerId}|${addressKey(row)}`));
  for (const batch of chunk(pending, 1000)) {
    const result = await prisma.customerAddress.createMany({ data: batch });
    createdAddresses += result.count;
  }

  const [customers, addresses, sample] = await Promise.all([
    prisma.customer.count(),
    prisma.customerAddress.count(),
    prisma.customer.findFirst({
      where: { firstName: "Spielcenter", lastName: "Royal" },
      include: { addresses: true },
    }),
  ]);

  console.log(JSON.stringify({
    sourceRows: records.length,
    grouped: people.length,
    skipped,
    createdCustomers,
    existingCustomers,
    createdAddresses,
    customers,
    addresses,
    sampleSaved: Boolean(sample?.addresses.length),
  }));
} finally {
  await prisma.$disconnect();
}
