import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

/**
 * Production safety net: if the database has migrations but no restaurant/menu,
 * the Vercel storefront falls back to file-* product IDs and checkout is blocked.
 * Seed once when the catalog is empty. Never re-seed a live catalog.
 */
const prisma = new PrismaClient();

try {
  const restaurantCount = await prisma.restaurant.count();
  const productCount = await prisma.product.count();
  if (restaurantCount > 0 && productCount > 0) {
    console.log(`Catalog ready (${productCount} products).`);
    process.exit(0);
  }

  console.log(`Catalog empty (restaurants=${restaurantCount}, products=${productCount}). Running seed…`);
  const result = spawnSync("npx", ["tsx", "prisma/seed.ts"], {
    cwd: process.cwd(),
    stdio: "inherit",
    shell: true,
    env: process.env,
  });
  if (result.status !== 0) {
    console.error("Catalog seed failed.");
    process.exit(result.status ?? 1);
  }
} catch (error) {
  console.error("Catalog check failed.", error);
  process.exit(1);
} finally {
  await prisma.$disconnect();
}
