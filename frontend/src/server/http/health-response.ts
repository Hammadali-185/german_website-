import { NextResponse, type NextRequest } from "next/server";
import {
  inspectDatabaseUrl,
  normalizeDatabaseUrl,
} from "@/server/db/normalize-database-url";

/** Liveness + optional DB probe. Never includes credentials. */
export async function healthResponse(req: NextRequest) {
  const raw = process.env.DATABASE_URL;
  const normalized = normalizeDatabaseUrl(raw);
  const before = inspectDatabaseUrl(raw);
  const after = inspectDatabaseUrl(normalized);
  let db: "up" | "down" | "skipped" = "skipped";
  let dbError: string | null = null;

  if (req.nextUrl.searchParams.get("db") === "1" && normalized) {
    try {
      const { prisma } = await import("@/server/db/prisma");
      await prisma.$queryRaw`SELECT 1`;
      db = "up";
    } catch (error) {
      db = "down";
      dbError =
        error instanceof Error ? error.message.split("\n")[0]!.slice(0, 180) : "unknown";
      dbError = dbError.replace(/postgresql:\/\/[^\s]+/gi, "postgresql://***");
    }
  }

  return NextResponse.json({
    ok: true,
    runtime: "next",
    databaseUrl: {
      before: {
        present: before.present,
        length: before.length,
        protocol: before.protocol,
        hasWrappingQuotes: before.hasWrappingQuotes,
        hasWhitespace: before.hasWhitespace,
        hasChannelBinding: before.hasChannelBinding,
        hasPoolerHost: before.hasPoolerHost,
        hasNeonHost: before.hasNeonHost,
        hasExplicitPort: before.hasExplicitPort,
        parseIssue: before.parseIssue,
      },
      after: {
        port: after.port,
        queryKeys: after.queryKeys,
        hasChannelBinding: after.hasChannelBinding,
        hasPoolerHost: after.hasPoolerHost,
        hasNeonHost: after.hasNeonHost,
        parseIssue: after.parseIssue,
      },
    },
    db,
    dbError,
  });
}
