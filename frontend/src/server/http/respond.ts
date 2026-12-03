import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { HttpError } from "@/server/utils/http";

export function json(data: unknown, init?: ResponseInit) {
  return NextResponse.json(data, init);
}

export function handleRouteError(error: unknown) {
  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        error: "Die Eingaben sind unvollständig oder ungültig.",
        code: "VALIDATION",
        issues: error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      },
      { status: 400 },
    );
  }
  if (error instanceof HttpError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  console.error(error);
  return NextResponse.json({ error: "Interner Fehler.", code: "INTERNAL" }, { status: 500 });
}
