-- Additive only: rate-limit buckets for serverless isolates.
-- Does not drop or rewrite existing data.
-- Payment sync relies on bumping Order.updatedAt (no Payment.updatedAt column required).

CREATE TABLE IF NOT EXISTS "RateLimitBucket" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "resetAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key")
);
