import { schemaBootstrap } from "@/server/db/schema-bootstrap";

const phrase = String.raw`Toni['’]s[[:space:]]+Pizzablitz`;
const pattern = `$toni$${phrase}$toni$`;

/** Stored shop names that still say "Toni's Pizzablitz" are rewritten once. Display code also strips the phrase. */
const statements = [
  `UPDATE "Restaurant" SET "tradeName" = regexp_replace("tradeName", ${pattern}, 'Pizzablitz', 'gi') WHERE "tradeName" ~* ${pattern}`,
  `UPDATE "Restaurant" SET "publicName" = regexp_replace("publicName", ${pattern}, 'Pizzablitz', 'gi') WHERE "publicName" ~* ${pattern}`,
  `UPDATE "Restaurant" SET "legalName" = regexp_replace("legalName", ${pattern}, 'Pizzablitz', 'gi') WHERE "legalName" ~* ${pattern}`,
  `DO $$ BEGIN
    IF to_regclass('"InvoiceSettings"') IS NOT NULL THEN
      UPDATE "InvoiceSettings" SET "tradeName" = regexp_replace("tradeName", ${pattern}, 'Pizzablitz', 'gi') WHERE "tradeName" ~* ${pattern};
      UPDATE "InvoiceSettings" SET "legalName" = regexp_replace("legalName", ${pattern}, 'Pizzablitz', 'gi') WHERE "legalName" ~* ${pattern};
    END IF;
    IF to_regclass('"PrintSettings"') IS NOT NULL THEN
      UPDATE "PrintSettings" SET "receiptHeader" = regexp_replace("receiptHeader", ${pattern}, 'Pizzablitz', 'gi') WHERE "receiptHeader" ~* ${pattern};
    END IF;
    IF to_regclass('"Invoice"') IS NOT NULL THEN
      UPDATE "Invoice"
      SET "businessJson" = regexp_replace("businessJson"::text, ${pattern}, 'Pizzablitz', 'gi')::jsonb
      WHERE "businessJson"::text ~* ${pattern};
    END IF;
  END $$`,
];

export const ensurePublicShopName = schemaBootstrap("public-shop-name", statements);
