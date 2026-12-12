-- Customer, admin, and print must not show the old "Toni's Pizzablitz" shop name.
UPDATE "Restaurant"
SET "tradeName" = regexp_replace("tradeName", 'Toni[''’]s[[:space:]]+Pizzablitz', 'Pizzablitz', 'gi')
WHERE "tradeName" ~* 'Toni[''’]s[[:space:]]+Pizzablitz';

UPDATE "Restaurant"
SET "publicName" = regexp_replace("publicName", 'Toni[''’]s[[:space:]]+Pizzablitz', 'Pizzablitz', 'gi')
WHERE "publicName" ~* 'Toni[''’]s[[:space:]]+Pizzablitz';

UPDATE "Restaurant"
SET "legalName" = regexp_replace("legalName", 'Toni[''’]s[[:space:]]+Pizzablitz', 'Pizzablitz', 'gi')
WHERE "legalName" ~* 'Toni[''’]s[[:space:]]+Pizzablitz';

UPDATE "InvoiceSettings"
SET "tradeName" = regexp_replace("tradeName", 'Toni[''’]s[[:space:]]+Pizzablitz', 'Pizzablitz', 'gi')
WHERE "tradeName" ~* 'Toni[''’]s[[:space:]]+Pizzablitz';

UPDATE "InvoiceSettings"
SET "legalName" = regexp_replace("legalName", 'Toni[''’]s[[:space:]]+Pizzablitz', 'Pizzablitz', 'gi')
WHERE "legalName" ~* 'Toni[''’]s[[:space:]]+Pizzablitz';

UPDATE "PrintSettings"
SET "receiptHeader" = regexp_replace("receiptHeader", 'Toni[''’]s[[:space:]]+Pizzablitz', 'Pizzablitz', 'gi')
WHERE "receiptHeader" ~* 'Toni[''’]s[[:space:]]+Pizzablitz';

UPDATE "Invoice"
SET "businessJson" = regexp_replace("businessJson"::text, 'Toni[''’]s[[:space:]]+Pizzablitz', 'Pizzablitz', 'gi')::jsonb
WHERE "businessJson"::text ~* 'Toni[''’]s[[:space:]]+Pizzablitz';
