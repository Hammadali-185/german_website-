# Safe apply instructions — `RateLimitBucket`

**Status:** prepared, **not applied** (requires explicit approval per environment).

## What this migration does

- Migration folder: `backend/prisma/migrations/20261203120000_rate_limit_bucket`
- SQL: additive `CREATE TABLE IF NOT EXISTS "RateLimitBucket"` only
- Columns: `key` (TEXT PK), `count` (INT NOT NULL DEFAULT 0), `resetAt` (TIMESTAMP(3) NOT NULL)
- Does **not** alter, drop, or rewrite any existing tables/data
- Does **not** add `Payment.updatedAt` (that change was intentionally reverted)

## Schema / runtime alignment

| Layer | Shape |
|-------|--------|
| Prisma (`backend` + `frontend` schema) | `model RateLimitBucket { key String @id; count Int @default(0); resetAt DateTime }` |
| Migration SQL | Matching `CREATE TABLE` + PK on `key` |
| Runtime (`frontend/src/server/middleware/rateLimit.ts`) | `SELECT` / `INSERT … ON CONFLICT ("key")` / `UPDATE … RETURNING "count"` |

Without the table, `consumeRateLimit` **fails open** (logs a warning and allows the request).

## Prerequisites

1. Explicit written approval for the target environment (local / Neon preview / production).
2. Confirm you are **not** running `prisma migrate reset`.
3. Prefer `DIRECT_URL` (non-pooled Neon) for migrate CLI.

## Apply (manual, after approval)

From repo root, with env pointing at the **target** database:

```bash
cd backend
# Ensure DATABASE_URL (pooled) and DIRECT_URL (direct) are set for the target Neon DB.
npx prisma migrate deploy
```

Or apply only this SQL via a Neon SQL console (same content as `migration.sql`), then mark the migration applied if you use Prisma migrate history manually — prefer `migrate deploy` so `_prisma_migrations` stays consistent.

## Verify after apply

```sql
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'RateLimitBucket'
ORDER BY ordinal_position;
```

Expected: `key` text, `count` integer default 0, `resetAt` timestamp without time zone (Prisma `TIMESTAMP(3)`).

Optional runtime check: hit login repeatedly from one IP until HTTP 429, or run unit tests with a DB that has the table.

## Rollback

Dropping the table returns to fail-open behavior (requests still succeed; rate limit stops enforcing). Prefer leaving the empty table in place rather than dropping unless required.

```sql
-- Only if explicitly approved to undo:
-- DROP TABLE IF EXISTS "RateLimitBucket";
```

Do **not** run `prisma migrate reset`.
