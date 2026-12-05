import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const text = readFileSync("backend/.env", "utf8");
for (const line of text.split(/\r?\n/)) {
  const match = line.match(/^([^#=]+)=(.*)$/);
  if (!match) continue;
  const key = match[1].trim();
  if (process.env[key] === undefined) process.env[key] = match[2].trim();
}

const restore = JSON.parse(readFileSync("docs/phase8c-hours-restore.json", "utf8"));
const prisma = new PrismaClient();
if (restore?.created) {
  await prisma.openingHours.delete({ where: { id: restore.id } }).catch(() => undefined);
} else if (restore?.id) {
  await prisma.openingHours.update({
    where: { id: restore.id },
    data: { opens: restore.opens, closes: restore.closes },
  });
}
console.log("RESTORED", restore?.day, restore?.id);
await prisma.$disconnect();
