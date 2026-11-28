import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";

const backendRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
try {
  const text = readFileSync(path.join(backendRoot, ".env"), "utf8");
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([^#=]+)=(.*)$/);
    if (!match) continue;
    const key = match[1].trim();
    if (process.env[key] === undefined) process.env[key] = match[2].trim();
  }
} catch {
  // DATABASE_URL may already be set.
}

const prisma = new PrismaClient();
const skus = ["220", "221", "223", "224", "225", "226", "227", "228"];

async function main() {
  const groups = await prisma.choiceGroup.findMany({
    where: {
      variant: { product: { sku: { in: skus } } },
      name: { contains: "Ihre Wahl", mode: "insensitive" },
      NOT: { name: { contains: "Salat", mode: "insensitive" } },
    },
    include: { options: true },
  });

  let updated = 0;
  for (const group of groups) {
    for (const option of group.options) {
      if (!/reis\+|pommes\+/i.test(option.label)) continue;
      if (option.priceCents === 450) continue;
      await prisma.choiceOption.update({ where: { id: option.id }, data: { priceCents: 450 } });
      updated += 1;
      console.log(group.name, option.label, "-> 450");
    }
  }
  console.log("choice options updated", updated);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
