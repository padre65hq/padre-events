import { after } from "next/server";

import { allowSend, openAccess } from "@/lib/popup-staff/auth";
import { sendToShopify } from "@/lib/popup-staff/customers";
import { sdb } from "@/lib/popup-staff/db";
import { createInterest, InterestCreate } from "@/lib/popup-staff/records";
import { clientIp, handler, json, readJson } from "@/lib/social/http";
import { hashIp } from "@/lib/social/secrets";

export const preferredRegion = "dub1";
export const maxDuration = 60;

/**
 * Customer details are write-only from the app: nothing on screen lists them,
 * because customers may be holding the phone. Each one is also sent to
 * Shopify as a customer (lib/popup-staff/customers.ts).
 */
export const POST = handler(async (req: Request) => {
  const s = await openAccess();
  const body = await readJson(req, InterestCreate, 8192);
  const d = await sdb();
  // Open form: at most 20 customers per connection per 10 minutes.
  await allowSend(d, hashIp(clientIp(req)), "customer", 20, 10);
  const enquiry = await createInterest(d, s, body);
  // Saved first; then sent to Shopify as a customer once the reply has gone.
  // If Shopify is unreachable the minute timer retries it.
  after(() => sendToShopify(d, s.space, enquiry.id).catch(() => {}));
  return json({ enquiry }, { status: 201 });
});
