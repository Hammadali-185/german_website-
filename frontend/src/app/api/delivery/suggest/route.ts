import { z } from "zod";
import { apiRoute } from "@/server/http/api-route";
import { json } from "@/server/http/respond";
import { suggestAddresses } from "@/server/services/delivery/geocode.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = apiRoute(async ({ req }) => {
  const query = z.string().trim().min(2).max(120).parse(req.nextUrl.searchParams.get("q") ?? "");
  return json({ suggestions: await suggestAddresses(query) });
});
