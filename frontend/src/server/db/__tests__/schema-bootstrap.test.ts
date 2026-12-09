import { afterAll, describe, expect, it } from "vitest";
import { loadBackendEnv } from "@/server/__tests__/load-backend-env";

loadBackendEnv();

const { prisma } = await import("@/server/db/prisma");
const { schemaBootstrap } = await import("@/server/db/schema-bootstrap");

const name = `test-${Date.now()}`;
const counter = `${name}-runs`;
/** Each run of the bootstrap statements bumps this counter row. */
const bump = `INSERT INTO "SchemaBootstrap" ("name", "hash") VALUES ('${counter}', '1')
  ON CONFLICT ("name") DO UPDATE SET "hash" = ("SchemaBootstrap"."hash"::int + 1)::text`;

async function runs() {
  const rows = await prisma.$queryRaw<Array<{ hash: string }>>`SELECT "hash" FROM "SchemaBootstrap" WHERE "name" = ${counter}`;
  return Number(rows[0]?.hash ?? 0);
}

describe("schema bootstrap", () => {
  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM "SchemaBootstrap" WHERE "name" IN (${name}, ${counter})`;
  });

  it("applies statements once, then a fresh instance skips them until they change", async () => {
    await schemaBootstrap(name, [bump])();
    expect(await runs()).toBe(1);

    await schemaBootstrap(name, [bump])();
    expect(await runs()).toBe(1);

    await schemaBootstrap(name, [bump, "SELECT 1"])();
    expect(await runs()).toBe(2);
  });
});
