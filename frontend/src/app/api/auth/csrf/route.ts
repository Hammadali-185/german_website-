import { NextResponse } from "next/server";
import { issueCsrf } from "@/server/auth/cookies";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const res = NextResponse.json({ csrfToken: "pending" });
  const csrfToken = issueCsrf(res);
  return NextResponse.json({ csrfToken }, { headers: res.headers });
}
