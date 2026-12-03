import { NextResponse, type NextRequest } from "next/server";
import type { User } from "@prisma/client";
import { CSRF_COOKIE, issueCsrf, readCookie } from "@/server/auth/cookies";
import { assertAdmin, assertUser, loadSessionUser } from "@/server/auth/session";
import { handleRouteError } from "@/server/http/respond";
import { HttpError } from "@/server/utils/http";

export type ApiContext = {
  req: NextRequest;
  params: Record<string, string | string[]>;
  user: User | null;
};

type ApiOptions = {
  auth?: "user" | "admin" | "optional";
  csrf?: boolean;
};

type RouteContext = {
  params: Promise<Record<string, string | string[]>>;
};

async function enforceCsrf(req: NextRequest) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return;
  const cookie = await readCookie(CSRF_COOKIE);
  const header = req.headers.get("x-csrf-token");
  if (!cookie || !header || cookie !== header) {
    throw new HttpError(403, "CSRF-Prüfung fehlgeschlagen.", "CSRF");
  }
}

export function apiRoute(
  handler: (ctx: ApiContext) => Promise<NextResponse>,
  options: ApiOptions = { auth: "optional", csrf: true },
) {
  return async (req: NextRequest, context: RouteContext) => {
    try {
      if (options.csrf !== false) await enforceCsrf(req);
      let user = await loadSessionUser();
      if (options.auth === "user") user = assertUser(user);
      if (options.auth === "admin") user = assertAdmin(user);
      const rawParams = context?.params ? await context.params : {};
      const response = await handler({ req, params: rawParams, user });
      if (!(await readCookie(CSRF_COOKIE))) issueCsrf(response);
      return response;
    } catch (error) {
      return handleRouteError(error);
    }
  };
}
