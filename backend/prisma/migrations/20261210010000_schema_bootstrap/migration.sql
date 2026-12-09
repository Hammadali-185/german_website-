CREATE TABLE IF NOT EXISTS "SchemaBootstrap" (
    "name" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SchemaBootstrap_pkey" PRIMARY KEY ("name")
);
