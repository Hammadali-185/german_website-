import { z } from "zod";
import { NextResponse, type NextRequest } from "next/server";
import { clientKey, consumeRateLimit } from "@/server/middleware/rateLimit";
import { json } from "@/server/http/respond";
import { HttpError } from "@/server/utils/http";
import {
  authenticatePrintAgent,
  claimNextJob,
  jobDocument,
  recordPrinters,
  reportJob,
} from "./print.service";

export async function handlePrintAgentRequest(req: NextRequest, method: string, path: string[]) {
  await consumeRateLimit({ key: clientKey(req, "print-agent"), limit: 120, windowMs: 60_000 });
  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const agent = await authenticatePrintAgent(token);
  await consumeRateLimit({ key: `print-agent:${agent.id}`, limit: 60, windowMs: 60_000 });
  const join = path.join("/");

  if (method === "POST" && join === "print-agent/heartbeat") {
    const body = z
      .object({
        printers: z
          .array(z.object({ name: z.string().trim().min(1).max(200), online: z.boolean(), preferred: z.boolean().optional() }))
          .max(50),
      })
      .parse(await req.json());
    await recordPrinters(agent.id, body.printers);
    return json({ ok: true });
  }

  if (method === "POST" && join === "print-agent/jobs/claim") {
    return json(await claimNextJob(agent.id));
  }

  if (method === "GET" && path[1] === "jobs" && path[3] === "document" && path.length === 4) {
    const claimToken = req.nextUrl.searchParams.get("claim") ?? "";
    const file = await jobDocument(agent.id, path[2]!, claimToken);
    return NextResponse.redirect(new URL(file.pagePath, req.url), 307);
  }

  if (method === "POST" && path[1] === "jobs" && path[3] === "result" && path.length === 4) {
    const body = z
      .object({
        claimToken: z.string().min(16),
        outcome: z.enum(["SUBMITTED", "FAILED", "SPOOLER_COMPLETED"]),
        error: z.string().max(300).optional(),
      })
      .parse(await req.json());
    return json(await reportJob(agent.id, path[2]!, body));
  }

  throw new HttpError(404, "API-Route nicht gefunden.", "NOT_FOUND");
}
