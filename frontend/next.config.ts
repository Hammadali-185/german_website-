import type { NextConfig } from "next";
import { apiFallbackRewrites } from "./src/lib/public-url";

/**
 * Dual-run API strategy (Phase 9+):
 * - Next App Router Route Handlers (including dynamic segments) always win.
 * - Optional Express proxy is a *fallback* rewrite only — never default/afterFiles,
 *   which previously shadowed `/api/admin/[...path]`, `/api/legal/[page]`, etc.
 * - Independent production: EXPRESS_API_FALLBACK=false (default) or empty/unsafe
 *   BACKEND_URL → no rewrites; unmatched `/api` returns Next 404 (no localhost/Render proxy).
 * - Dual-run rollback: EXPRESS_API_FALLBACK=true + public BACKEND_URL (never private on Vercel).
 */
const nextConfig: NextConfig = {
  transpilePackages: ["@pizzablitz/shared"],
  serverExternalPackages: ["argon2", "@prisma/client"],
  eslint: { ignoreDuringBuilds: true },
  // Legal JSON under repo `/data` must ship with serverless Route Handlers on Vercel.
  outputFileTracingIncludes: {
    "/api/**/*": ["../data/**/*"],
  },
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
  async rewrites() {
    return {
      fallback: [...apiFallbackRewrites()],
    };
  },
};

export default nextConfig;
