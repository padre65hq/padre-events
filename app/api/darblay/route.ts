import { after, NextResponse } from "next/server";

import { emailError, normaliseEmail } from "@/lib/email-rules";
import { nameError, normaliseName } from "@/lib/name-rules";
import { addNewsletterTick, findDarblayRow, sendDarblayToShopify } from "@/lib/darblay";
import { issueRowToken } from "@/lib/row-token";
import { appendPopupSignup, isPopupSheetConfigured } from "@/lib/sheets";
import { MAX_BODY_BYTES } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * RSVPs from the December pop-up page at /darblay (12 D'Arblay St, Soho,
 * 18 to 20 December 2026).
 *
 * Same spreadsheet and same tab as /api/popup and /api/model-search, with
 * "darblay" in the Source column, so one list answers "who is coming" across
 * every pop-up. Name and email only; the newsletter column is filled ONLY
 * when the visitor ticked the box (unticked by default on the page).
 *
 * One row per email: a repeat RSVP returns the first row (adding the newsletter
 * tick if given this time). Each RSVP also becomes a Shopify customer, never a
 * duplicate (lib/darblay-shopify.ts). That runs after the response is sent, so
 * the visitor never waits on Shopify; failures are retried by the minute timer.
 *
 * The reply carries a row token so "Add to Calendar" can mark column E through
 * the pop-up's own /api/popup/calendar.
 *
 * Request bodies are never logged: they carry an email address.
 */

const jsonHeaders = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store, no-cache, must-revalidate",
} as const;

function problem(status: number, message: string, field?: "name" | "email") {
  return NextResponse.json(
    { ok: false, message, errors: field ? { [field]: message } : {} },
    { status, headers: jsonHeaders },
  );
}

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return problem(415, "Unsupported content type.");
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return problem(413, "That request was too large.");
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return problem(400, "We could not read that request.");
  }
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    return problem(413, "That request was too large.");
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return problem(400, "We could not read that request.");
  }
  if (typeof body !== "object" || body === null) {
    return problem(400, "We could not read that request.");
  }

  const payload = body as Record<string, unknown>;

  // Honeypot: accepted silently so bots learn nothing, but logged so a trap
  // that password managers start filling shows up rather than eating people.
  if (typeof payload.website === "string" && payload.website.length > 0) {
    console.warn(
      "[darblay] honeypot tripped — RSVP discarded. If this is a real person, " +
        "the trap is being autofilled and must be changed.",
    );
    return NextResponse.json({ ok: true }, { status: 200, headers: jsonHeaders });
  }

  const nameMessage = nameError(payload.name);
  if (nameMessage) return problem(422, nameMessage, "name");

  const emailMessage = emailError(payload.email);
  if (emailMessage) return problem(422, emailMessage, "email");

  if (!isPopupSheetConfigured()) {
    return problem(503, "Sign-ups are not available right now.");
  }

  const name = normaliseName(String(payload.name));
  const email = normaliseEmail(payload.email as string);
  // Strictly the boolean: a string like "false" must never become consent.
  const newsletter = payload.newsletter === true;
  const at = new Date().toISOString();

  let rowNumber: number | null;
  try {
    const existing = await findDarblayRow(email);
    if (existing) {
      rowNumber = existing.rowNumber;
      const newlyTicked = newsletter && !existing.newsletter;
      if (newlyTicked) await addNewsletterTick(existing.rowNumber);
      if (newlyTicked || existing.shopify !== "Sent") {
        after(() =>
          sendDarblayToShopify(existing.rowNumber, {
            name: existing.name || name,
            email,
            newsletter: newsletter || existing.newsletter.startsWith("Yes"),
            at,
          }, existing.shopify),
        );
      }
    } else {
      ({ rowNumber } = await appendPopupSignup({ name, email, phone: "", source: "darblay", newsletter }));
      const row = rowNumber;
      if (row !== null) after(() => sendDarblayToShopify(row, { name, email, newsletter, at }));
    }
  } catch (error) {
    console.error("[darblay] append failed:", error instanceof Error ? error.message : "unknown");
    return problem(500, "We could not save that. Please try again.");
  }

  const token = rowNumber === null ? null : issueRowToken(rowNumber, "popup");
  return NextResponse.json({ ok: true, token }, { status: 200, headers: jsonHeaders });
}

export async function GET() {
  return problem(405, "Method not allowed.");
}
