import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Liveness only — no DB. Used for warm-up and deploy checks. */
export async function GET() {
  return NextResponse.json({ ok: true, runtime: "next" });
}
