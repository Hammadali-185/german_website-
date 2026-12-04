import { NextResponse, type NextRequest } from "next/server";
import { issueCsrf } from "@/server/auth/cookies";
import { apiRoute } from "@/server/http/api-route";
import { dispatchApi } from "@/server/http/dispatch-api";
import { healthResponse } from "@/server/http/health-response";
import { handleRouteError } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<Record<string, string | string[]>> };

function pathFromParams(raw: string | string[] | undefined) {
  if (Array.isArray(raw)) return raw.map(String);
  if (raw) return String(raw).split("/").filter(Boolean);
  return [] as string[];
}

/**
 * Single serverless function for all `/api/*` on Vercel Hobby (12-function limit).
 * Paths and methods are dispatched in `dispatchApi` — URL contracts unchanged.
 */
const handler = apiRoute(async ({ req, params, user }) => {
  const path = pathFromParams(params.path);
  return dispatchApi({ req, path, user });
});

/** Health + CSRF skip apiRoute wrapper so CSRF Set-Cookie matches JSON body token. */
export async function GET(req: NextRequest, context: RouteContext) {
  const params = await context.params;
  const path = pathFromParams(params.path);
  const join = path.join("/");
  if (join === "health") {
    return healthResponse(req);
  }
  if (join === "auth/csrf") {
    try {
      const res = NextResponse.json({ csrfToken: "pending" });
      const csrfToken = issueCsrf(res);
      return NextResponse.json({ csrfToken }, { headers: res.headers });
    } catch (error) {
      console.error("[auth/csrf] failed", {
        name: error instanceof Error ? error.name : "unknown",
        message:
          error instanceof Error
            ? error.message.split("\n")[0]!.slice(0, 180).replace(/postgresql:\/\/\S+/gi, "postgresql://***")
            : "unknown",
      });
      return handleRouteError(error);
    }
  }
  return handler(req, context);
}

export const POST = handler;
export const PATCH = handler;
export const DELETE = handler;
export const PUT = handler;
