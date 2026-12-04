import { NextResponse, type NextRequest } from "next/server";
import {
  inspectDatabaseUrl,
  normalizeDatabaseUrl,
} from "@/server/db/normalize-database-url";

function scrubDbError(error: unknown): string {
  const name = error instanceof Error ? error.name : "Error";
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "unknown";
  const line = `${name}: ${message}`.split("\n")[0]!.slice(0, 220);
  return line
    .replace(/postgresql:\/\/[^\s"'`]+/gi, "postgresql://***")
    .replace(/postgres:\/\/[^\s"'`]+/gi, "postgres://***");
}

/** Liveness + optional DB probe. Never includes credentials. */
export async function healthResponse(req: NextRequest) {
  const raw = process.env.DATABASE_URL;
  const normalized = normalizeDatabaseUrl(raw);
  const before = inspectDatabaseUrl(raw);
  const after = inspectDatabaseUrl(normalized);
  let db: "up" | "down" | "skipped" = "skipped";
  let dbError: string | null = null;

  const wantDb = req.nextUrl.searchParams.get("db") === "1";
  if (wantDb) {
    if (!normalized || after.parseIssue) {
      db = "down";
      dbError = after.parseIssue ?? before.parseIssue ?? "DATABASE_URL is not usable.";
    } else {
      try {
        const { prisma } = await import("@/server/db/prisma");
        await prisma.$queryRaw`SELECT 1`;
        db = "up";
      } catch (error) {
        db = "down";
        dbError = scrubDbError(error);
        console.error("[health] database probe failed", {
          name: error instanceof Error ? error.name : "unknown",
          code:
            error && typeof error === "object" && "code" in error
              ? String((error as { code?: unknown }).code ?? "")
              : undefined,
          message: dbError,
        });
      }
    }
  }

  return NextResponse.json({
    // Process liveness only — does NOT mean the database is reachable.
    ok: true,
    runtime: "next",
    databaseReady: wantDb ? db === "up" : null,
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
        hasLocalhostHost: before.hasLocalhostHost,
        hasUserInfo: before.hasUserInfo,
        hasExplicitPort: before.hasExplicitPort,
        parseIssue: before.parseIssue,
      },
      after: {
        port: after.port,
        queryKeys: after.queryKeys,
        hasChannelBinding: after.hasChannelBinding,
        hasPoolerHost: after.hasPoolerHost,
        hasNeonHost: after.hasNeonHost,
        hasLocalhostHost: after.hasLocalhostHost,
        hasUserInfo: after.hasUserInfo,
        parseIssue: after.parseIssue,
      },
    },
    db,
    dbError,
  });
}
