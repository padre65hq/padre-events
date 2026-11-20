import { NextResponse } from "next/server";

import { readDoorList, setArrived } from "@/lib/door";
import { isKiezSheetConfigured } from "@/lib/kiez-sheets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/** The door list (names only) and arrival marks. No sign-in, by Daniel's choice. */

const privateHeaders = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store, no-cache, must-revalidate, private, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
} as const;

function fail(status: number, message: string) {
  return NextResponse.json({ ok: false, message }, { status, headers: privateHeaders });
}

export async function GET(request: Request) {
  if (!isKiezSheetConfigured()) return fail(503, "The guest sheet isn’t connected.");
  const test = new URL(request.url).searchParams.get("test") === "door";
  try {
    const guests = await readDoorList(test);
    return NextResponse.json({ ok: true, guests, fetchedAt: new Date().toISOString() }, { headers: privateHeaders });
  } catch (error) {
    console.error("[door] read failed:", error instanceof Error ? error.message : "unknown");
    return fail(502, "Couldn’t load the list. Check signal.");
  }
}

export async function POST(request: Request) {
  if (!isKiezSheetConfigured()) return fail(503, "The guest sheet isn’t connected.");
  const body = (await request.json().catch(() => null)) as { key?: unknown; arrived?: unknown; test?: unknown } | null;
  if (!body || typeof body.key !== "string" || typeof body.arrived !== "boolean") return fail(400, "Bad request.");
  try {
    const arrivedAt = await setArrived(body.key, body.arrived, body.test === true);
    return NextResponse.json({ ok: true, key: body.key, arrivedAt }, { headers: privateHeaders });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown";
    if (message === "unknown_guest") return fail(404, "That guest isn’t on the list any more.");
    console.error("[door] write failed:", message);
    return fail(502, "Didn’t save. Check signal and try again.");
  }
}
