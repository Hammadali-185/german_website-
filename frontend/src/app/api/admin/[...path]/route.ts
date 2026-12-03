import { NextResponse } from "next/server";
import { apiRoute } from "@/server/http/api-route";
import { handleAdminRequest } from "@/server/services/admin/admin-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handler = apiRoute(async ({ req, params, user }) => {
  const raw = params.path;
  const path = Array.isArray(raw) ? raw : raw ? String(raw).split("/").filter(Boolean) : [];
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.json().catch(() => ({}));
  const result = await handleAdminRequest({
    method: req.method,
    path,
    url: req.nextUrl,
    body,
    adminUserId: user!.id,
  });
  if (result.headers?.["content-type"]?.includes("text/csv")) {
    return new NextResponse(String(result.body), {
      status: result.status ?? 200,
      headers: result.headers,
    });
  }
  return NextResponse.json(result.body, { status: result.status ?? 200, headers: result.headers });
}, { auth: "admin" });

export const GET = handler;
export const POST = handler;
export const PATCH = handler;
export const DELETE = handler;
