import { afterEach, describe, expect, it } from "vitest";
import { coerceSecureCookiesFlag, resetEnvCache, secureCookies } from "../env";

describe("secureCookies / coerceSecureCookiesFlag", () => {
  afterEach(() => {
    delete process.env.SECURE_COOKIES;
    delete process.env.VERCEL;
    resetEnvCache();
  });

  it("accepts common dashboard spellings", () => {
    expect(coerceSecureCookiesFlag("true")).toBe("true");
    expect(coerceSecureCookiesFlag("True")).toBe("true");
    expect(coerceSecureCookiesFlag("1")).toBe("true");
    expect(coerceSecureCookiesFlag("yes")).toBe("true");
    expect(coerceSecureCookiesFlag("false")).toBe("false");
    expect(coerceSecureCookiesFlag("0")).toBe("false");
  });

  it("does not require DATABASE_URL to resolve the Secure flag", () => {
    delete process.env.DATABASE_URL;
    process.env.SECURE_COOKIES = "true";
    expect(secureCookies()).toBe(true);
  });

  it("defaults Secure on Vercel when unset", () => {
    delete process.env.SECURE_COOKIES;
    process.env.VERCEL = "1";
    expect(secureCookies()).toBe(true);
  });
});
