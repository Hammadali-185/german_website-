import { describe, expect, it } from "vitest";
import {
  describeDatabaseUrlIssue,
  inspectDatabaseUrl,
  normalizeDatabaseUrl,
} from "../normalize-database-url";

describe("normalizeDatabaseUrl", () => {
  it("strips quotes, BOM, DATABASE_URL= prefix, and whitespace", () => {
    const raw = '\uFEFF  DATABASE_URL="postgresql://u:p@ep-x.neon.tech/neondb?sslmode=require"  ';
    const out = normalizeDatabaseUrl(raw)!;
    expect(out.startsWith("postgresql://")).toBe(true);
    expect(out.includes('"')).toBe(false);
    expect(out).toContain(":5432/");
    expect(out.toLowerCase().startsWith("database_url")).toBe(false);
  });

  it("percent-encodes password characters that make Prisma report invalid port", () => {
    const withHash = normalizeDatabaseUrl("postgresql://u:p#secret@ep-x.neon.tech:5432/neondb")!;
    expect(withHash).toContain("p%23secret");
    expect(withHash).toContain("@ep-x.neon.tech:5432/");

    const withSlash = normalizeDatabaseUrl("postgresql://u:p/secret@ep-x.neon.tech:5432/neondb")!;
    expect(withSlash).toContain("p%2Fsecret");
  });

  it("uses 5432 for Neon pooler hosts (not 6543)", () => {
    const out = normalizeDatabaseUrl(
      "postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require",
    )!;
    expect(out).toContain(":5432/");
    expect(out).not.toContain(":6543");
    expect(out).not.toMatch(/channel_binding/i);
    expect(out).toContain("sslmode=require");
  });

  it("drops an empty port segment", () => {
    const out = normalizeDatabaseUrl("postgresql://u:p@ep-x.neon.tech:/neondb?sslmode=require")!;
    expect(out).toMatch(/ep-x\.neon\.tech:5432\/neondb/);
    expect(out).not.toContain("tech:/");
  });

  it("inspectDatabaseUrl never echoes credentials", () => {
    const info = inspectDatabaseUrl(
      "postgresql://neondb_owner:s3cret-value@ep-x-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
    );
    const blob = JSON.stringify(info);
    expect(blob).not.toMatch(/s3cret/);
    expect(blob).not.toMatch(/neondb_owner/);
    expect(info.hasPoolerHost).toBe(true);
    expect(info.hasNeonHost).toBe(true);
    expect(info.hasUserInfo).toBe(true);
    expect(describeDatabaseUrlIssue("not-a-url")).toBeTruthy();
  });

  it("flags localhost URLs that cannot work on Vercel", () => {
    const info = inspectDatabaseUrl("postgresql://localhost:5432/pizzablitz");
    expect(info.hasLocalhostHost).toBe(true);
    expect(info.hasUserInfo).toBe(false);
    expect(info.hasNeonHost).toBe(false);
    expect(info.parseIssue).toMatch(/user:password@host|Neon/i);
  });
});
