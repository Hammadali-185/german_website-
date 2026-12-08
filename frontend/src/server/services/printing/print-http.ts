import { z } from "zod";
import { NextResponse, type NextRequest } from "next/server";
import { clientKey, consumeRateLimit } from "@/server/middleware/rateLimit";
import { json } from "@/server/http/respond";
import { HttpError } from "@/server/utils/http";
import {
  completePrintPairing,
  pairingStatusForClaim,
  startPrintPairing,
} from "./pairing.service";
import {
  authenticatePrintAgent,
  claimNextJob,
  jobDocument,
  receiptForClaim,
  recordPrinters,
  reportJob,
} from "./print.service";

export async function handlePrintAgentRequest(req: NextRequest, method: string, path: string[]) {
  await consumeRateLimit({ key: clientKey(req, "print-agent"), limit: 120, windowMs: 60_000 });
  const join = path.join("/");

  // Pairing endpoints are unauthenticated; they use short-lived hashed secrets instead of the permanent agent token.
  if (method === "POST" && join === "print-agent/pairing/start") {
    await consumeRateLimit({ key: clientKey(req, "print-pairing-start"), limit: 10, windowMs: 15 * 60 * 1000 });
    const body = z.object({ computerName: z.string().trim().min(1).max(80).optional() }).parse(await req.json().catch(() => ({})));
    return json(await startPrintPairing({ computerName: body.computerName || "Restaurant-PC" }), { status: 201 });
  }
  if (method === "POST" && join === "print-agent/pairing/status") {
    // The desktop app polls every 3 s for up to 10 minutes; a tighter limit stalls pairing after approval.
    await consumeRateLimit({ key: clientKey(req, "print-pairing-status"), limit: 400, windowMs: 15 * 60 * 1000 });
    const body = z.object({ claimToken: z.string().min(20).max(200) }).parse(await req.json());
    return json(await pairingStatusForClaim(body.claimToken));
  }
  if (method === "POST" && join === "print-agent/pairing/complete") {
    await consumeRateLimit({ key: clientKey(req, "print-pairing-complete"), limit: 20, windowMs: 15 * 60 * 1000 });
    const body = z.object({ claimToken: z.string().min(20).max(200) }).parse(await req.json());
    return json(await completePrintPairing(body.claimToken));
  }

  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const agent = await authenticatePrintAgent(token);
  await consumeRateLimit({ key: `print-agent:${agent.id}`, limit: 60, windowMs: 60_000 });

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

  if (method === "GET" && path[1] === "jobs" && path[3] === "receipt" && path.length === 4) {
    const claimToken = req.nextUrl.searchParams.get("claim") ?? "";
    return json(await receiptForClaim(agent.id, path[2]!, claimToken));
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
