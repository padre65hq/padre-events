import { safeEqualStr } from "@/lib/social/secrets";
import { handler, HttpError, json } from "@/lib/social/http";
import { sendPending } from "@/lib/popup-staff/customers";
import { sdb } from "@/lib/popup-staff/db";
import { refreshIfDue } from "@/lib/popup-staff/sync";
import { db } from "@/lib/social/db";
import { sendPendingRequests } from "@/lib/social/request-shopify";
import { retryDarblayShopify } from "@/lib/darblay";
import { sendPendingSneakPeek } from "@/lib/social/sneak-peek";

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
  // D'Arblay pop-up RSVPs Shopify couldn't take at the time (column J of the pop-up sheet).
  const darblayRsvps = await retryDarblayShopify().catch((err) => {
    console.error("[darblay] retry failed:", err instanceof Error ? err.message : "unknown");
    return -1;
  });
  // Winter sneak peek signups Shopify couldn't take at the time.
  const sneakPeek = await sendPendingSneakPeek(await db()).catch((err) => {
    console.error("[sneak-peek] retry failed:", err instanceof Error ? err.message : "unknown");
    return -1;
  });
  return json({ result, customers, clubRequests, darblayRsvps, sneakPeek });
}

export const GET = handler(run);
export const POST = handler(run);
