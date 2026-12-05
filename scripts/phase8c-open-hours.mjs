import { readFileSync, writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const text = readFileSync("backend/.env", "utf8");
for (const line of text.split(/\r?\n/)) {
  const match = line.match(/^([^#=]+)=(.*)$/);
  if (!match) continue;
  const key = match[1].trim();
  if (process.env[key] === undefined) process.env[key] = match[2].trim();
}

const SHORT = { Sun: "SUNDAY", Mon: "MONDAY", Tue: "TUESDAY", Wed: "WEDNESDAY", Thu: "THURSDAY", Fri: "FRIDAY", Sat: "SATURDAY" };
const prisma = new PrismaClient();
const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", weekday: "short" }).formatToParts(new Date());
const day = SHORT[parts.find((part) => part.type === "weekday")?.value];
const restaurant = await prisma.restaurant.findFirst({ include: { hours: true } });
if (!restaurant) throw new Error("Restaurant missing");
const hour = restaurant.hours.find((entry) => entry.day === day);
const restore = hour
  ? { id: hour.id, opens: hour.opens, closes: hour.closes, created: false, day }
  : null;
if (hour) {
  await prisma.openingHours.update({ where: { id: hour.id }, data: { opens: "00:00", closes: "23:59" } });
} else {
  const created = await prisma.openingHours.create({
    data: { restaurantId: restaurant.id, day, label: day, opens: "00:00", closes: "23:59" },
  });
  restore.id = created.id;
  restore.created = true;
  restore.opens = "00:00";
  restore.closes = "23:59";
}
await prisma.restaurant.update({ where: { id: restaurant.id }, data: { holidayMode: false } });
writeFileSync("docs/phase8c-hours-restore.json", JSON.stringify(restore, null, 2));
const variant = await prisma.productVariant.findFirst({
  where: { product: { available: true }, choiceGroups: { none: { required: true } } },
  include: { product: true },
  orderBy: { priceCents: "desc" },
});
console.log(JSON.stringify({ day, hourId: restore?.id, product: variant?.product?.name, productId: variant?.productId, variantId: variant?.id }, null, 2));
await prisma.$disconnect();
