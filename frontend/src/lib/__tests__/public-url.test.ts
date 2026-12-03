import { describe, expect, it } from "vitest";
import {
  apiFallbackRewrites,
  expressFallbackOrigin,
  isAllowedExpressRewriteOrigin,
  isPrivateOrLoopbackHostname,
  publicApiBase,
} from "../public-url";

describe("expressFallbackOrigin", () => {
  it("returns empty when EXPRESS_API_FALLBACK=false (and default when unset)", () => {
    expect(expressFallbackOrigin("http://localhost:4000", "false")).toBe("");
    expect(expressFallbackOrigin("http://localhost:4000", "off")).toBe("");
    expect(expressFallbackOrigin("https://api.example.com", undefined)).toBe("");
    expect(expressFallbackOrigin("https://api.example.com", "")).toBe("");
  });

  it("returns empty when BACKEND_URL unset even if fallback allowed", () => {
    expect(expressFallbackOrigin("", "true")).toBe("");
    expect(expressFallbackOrigin("none", "true")).toBe("");
    expect(expressFallbackOrigin(undefined, "true")).toBe("");
  });

  it("does not invent localhost when unset", () => {
    expect(expressFallbackOrigin(undefined, "false")).toBe("");
    expect(publicApiBase("")).toBe("");
    expect(publicApiBase(undefined)).toBe("");
  });

  it("allows public origin when fallback explicitly enabled", () => {
    expect(expressFallbackOrigin("https://api.example.com/", "true")).toBe("https://api.example.com");
  });

  it("allows loopback dual-run only outside Vercel/production", () => {
    expect(expressFallbackOrigin("http://localhost:4000/", "true", { NODE_ENV: "development" })).toBe(
      "http://localhost:4000",
    );
    expect(expressFallbackOrigin("http://localhost:4000", "true", { VERCEL: "1" })).toBe("");
    expect(expressFallbackOrigin("http://127.0.0.1:4000", "true", { NODE_ENV: "production" })).toBe("");
  });

  it("rejects private LAN hosts even when fallback enabled", () => {
    expect(expressFallbackOrigin("http://10.0.0.5:4000", "true", { NODE_ENV: "development" })).toBe("");
    expect(expressFallbackOrigin("http://192.168.1.2:4000", "true", { VERCEL: "1" })).toBe("");
  });
});

describe("isPrivateOrLoopbackHostname / isAllowedExpressRewriteOrigin", () => {
  it("detects private and loopback hosts", () => {
    expect(isPrivateOrLoopbackHostname("localhost")).toBe(true);
    expect(isPrivateOrLoopbackHostname("127.0.0.1")).toBe(true);
    expect(isPrivateOrLoopbackHostname("10.1.2.3")).toBe(true);
    expect(isPrivateOrLoopbackHostname("api.example.com")).toBe(false);
  });

  it("blocks private rewrite targets on Vercel", () => {
    expect(isAllowedExpressRewriteOrigin("http://localhost:4000", { VERCEL: "1" })).toBe(false);
    expect(isAllowedExpressRewriteOrigin("https://pizza-api.onrender.com", { VERCEL: "1" })).toBe(true);
  });
});

describe("apiFallbackRewrites", () => {
  it("emits no rewrites when independent Next (fallback off or empty URL)", () => {
    expect(apiFallbackRewrites("https://api.example.com", "false")).toEqual([]);
    expect(apiFallbackRewrites("", "true")).toEqual([]);
    expect(apiFallbackRewrites("http://localhost:4000", "true", { VERCEL: "1" })).toEqual([]);
  });

  it("emits fallback rewrite only for safe public dual-run origin", () => {
    expect(apiFallbackRewrites("https://api.example.com", "true", { VERCEL: "1" })).toEqual([
      {
        source: "/api/:path*",
        destination: "https://api.example.com/api/:path*",
      },
    ]);
  });
});
