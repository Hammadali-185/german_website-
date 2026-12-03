import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { assertUser } from "@/server/auth/session";
import { addressSchema } from "@/server/services/authentication/auth.schema";
import { createAddress, listAddresses } from "@/server/services/authentication/auth.service";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async ({ user }) => {
  const current = assertUser(user);
  return json(await listAddresses(current.id));
}, { auth: "user" });

export const POST = apiRoute(async ({ req, user }) => {
  const current = assertUser(user);
  return NextResponse.json(await createAddress(current.id, addressSchema.parse(await req.json())), { status: 201 });
}, { auth: "user" });
