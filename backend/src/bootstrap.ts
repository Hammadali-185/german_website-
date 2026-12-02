import { spawnSync } from "node:child_process";
import { prisma } from "./database/prisma.js";

/**
 * If production was migrated but never seeded, the API returns NOT_READY and
 * Vercel falls back to file-* catalog IDs (checkout blocked). Seed only when empty.
 */
export async function ensureCatalogReady() {
  const restaurantCount = await prisma.restaurant.count();
  const productCount = await prisma.product.count();
  if (restaurantCount > 0 && productCount > 0) {
    console.log(`Catalog ready (${productCount} products).`);
    return;
  }

  console.log(`Catalog empty (restaurants=${restaurantCount}, products=${productCount}). Running seed…`);
  const result = spawnSync("npx", ["tsx", "prisma/seed.ts"], {
    cwd: process.cwd(),
    stdio: "inherit",
    shell: true,
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error("Catalog seed failed on startup.");
  }

  const after = await prisma.product.count();
  if (after < 1) throw new Error("Catalog is still empty after seed.");
  console.log(`Catalog seeded (${after} products).`);
}
