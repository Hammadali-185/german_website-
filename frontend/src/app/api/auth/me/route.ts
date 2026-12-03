import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { profileSchema, publicUser } from "@/server/services/authentication/auth.schema";
import { updateProfile } from "@/server/services/authentication/auth.service";
import { assertUser } from "@/server/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async ({ user }) => json({ user: user ? publicUser(user) : null }));

export const PATCH = apiRoute(async ({ req, user }) => {
  const current = assertUser(user);
  return json(await updateProfile(current.id, profileSchema.parse(await req.json())));
}, { auth: "user" });
