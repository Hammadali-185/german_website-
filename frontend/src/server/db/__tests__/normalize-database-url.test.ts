import { describe, expect, it } from "vitest";
import {
  describeDatabaseUrlIssue,
  normalizeDatabaseUrl,
} from "../normalize-database-url";

describe("normalizeDatabaseUrl", () => {
  it("strips quotes, BOM, and surrounding whitespace", () => {
    const raw = '\uFEFF  "postgresql://u:p@ep-x.neon.tech/neondb?sslmode=require"  ';
    const out = normalizeDatabaseUrl(raw)!;
    expect(out.startsWith("postgresql://")).toBe(true);
    expect(out.includes('"')).toBe(false);
    expect(out).toContain(":5432/");
  });

  it("percent-encodes password characters that make Prisma report invalid port", () => {
    const withHash = normalizeDatabaseUrl("postgresql://u:p#secret@ep-x.neon.tech:5432/neondb")!;
    expect(withHash).toContain("p%23secret");
    expect(withHash).toContain("@ep-x.neon.tech:5432/");

    const withSlash = normalizeDatabaseUrl("postgresql://u:p/secret@ep-x.neon.tech:5432/neondb")!;
    expect(withSlash).toContain("p%2Fsecret");

    const withAt = normalizeDatabaseUrl("postgresql://u:p@ssword@ep-x.neon.tech:5432/neondb")!;
    // userinfo is everything before the last @host — ambiguous; ensure result still has host:port
    expect(withAt).toMatch(/@ep-x\.neon\.tech:5432\//);
  });

  it("adds explicit Neon ports when missing", () => {
    expect(normalizeDatabaseUrl("postgresql://u:p@ep-x.eu-central-1.aws.neon.tech/neondb")).toContain(
      ":5432/",
    );
    expect(
      normalizeDatabaseUrl("postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/neondb"),
    ).toContain(":6543/");
  });

  it("drops an empty port segment", () => {
    const out = normalizeDatabaseUrl("postgresql://u:p@ep-x.neon.tech:/neondb?sslmode=require")!;
    expect(out).toMatch(/ep-x\.neon\.tech:5432\/neondb/);
    expect(out).not.toContain("tech:/");
  });

  it("describeDatabaseUrlIssue never echoes credentials", () => {
    const msg = describeDatabaseUrlIssue("not-a-url");
    expect(msg).toBeTruthy();
    expect(msg).not.toMatch(/not-a-url/);
  });
});
