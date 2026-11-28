import { safeEqualStr } from "@/lib/social/secrets";
import { handler, HttpError, json } from "@/lib/social/http";
import { sendPending } from "@/lib/popup-staff/customers";
import { sdb } from "@/lib/popup-staff/db";
import { refreshIfDue } from "@/lib/popup-staff/sync";
import { db } from "@/lib/social/db";
import { sendPendingRequests } from "@/lib/social/request-shopify";

export const preferredRegion = "dub1";
export const maxDuration = 60;

/**
 * Called once a minute by Supabase pg_cron (see docs/popup-staff/SETUP.md).
 * Refreshes stock if pop-up mode is on and it's due, and retries any
 * customer details that haven't reached Shopify yet.
 */
async function run(req: Request) {
  const secret = process.env.STAFF_CRON_SECRET;
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || secret.length < 24 || !safeEqualStr(got, secret)) throw new HttpError(401, "unauthorised");
  const result = await refreshIfDue("live");
  // Customer details Shopify couldn't take at the time.
  const customers = await sendPending(await sdb(), "live");
  // Club requests Shopify couldn't take at the time.
  const clubRequests = await sendPendingRequests(await db());
  return json({ result, customers, clubRequests });
}

export const GET = handler(run);
export const POST = handler(run);
