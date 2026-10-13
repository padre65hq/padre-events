import { NextResponse } from "next/server";

import { markKiezCalendarAdded, isKiezSheetConfigured } from "@/lib/kiez-sheets";
import { jsonHeaders, problem, readJsonBody } from "@/lib/kiez-request";
import { verifyRowToken } from "@/lib/row-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Notes on the guest's own row that they took the calendar file. The row is
 * named only by the signed token /api/kiez handed back, so nobody can mark
 * somebody else's. A failed note is not the guest's problem: the file is
 * already downloading, so this answers ok either way.
 */
export async function POST(request: Request) {
  const read = await readJsonBody(request);
  if ("error" in read) return read.error;

  const token = read.payload.token;
  // The token's scope says which tab the row is on.
  const scopes = [
    { scope: "kiez", test: false, list: "rsvp" },
    { scope: "kiez-test", test: true, list: "rsvp" },
    { scope: "kiez-ig", test: false, list: "instagram" },
    { scope: "kiez-ig-test", test: true, list: "instagram" },
  ] as const;
  let rowNumber: number | null = null;
  let target: (typeof scopes)[number] = scopes[0];
  for (const candidate of scopes) {
    rowNumber = verifyRowToken(token, candidate.scope);
    if (rowNumber !== null) { target = candidate; break; }
  }
  if (rowNumber === null) return problem(403, "That link has expired.");

  if (!isKiezSheetConfigured()) return problem(503, "Not available right now.");

  try {
    await markKiezCalendarAdded(rowNumber, target.test, target.list);
  } catch (error) {
    console.error("[kiez/calendar] update failed:", error instanceof Error ? error.message : "unknown");
  }
  return NextResponse.json({ ok: true }, { status: 200, headers: jsonHeaders });
}

export async function GET() {
  return problem(405, "Method not allowed.");
}
