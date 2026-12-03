import { apiRoute } from "@/server/http/api-route";
import { param } from "@/server/http/params";
import { json } from "@/server/http/respond";
import { assertUser } from "@/server/auth/session";
import { deleteAddress } from "@/server/services/authentication/auth.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const DELETE = apiRoute(async ({ params, user }) => {
  const current = assertUser(user);
  await deleteAddress(current.id, param(params.id));
  return json({ ok: true });
}, { auth: "user" });
