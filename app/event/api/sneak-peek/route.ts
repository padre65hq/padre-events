import { after } from "next/server";
import { z } from "zod";

import { db } from "@/lib/social/db";
import { clientIp, handler, json, readJson } from "@/lib/social/http";
import { sendSneakPeekToShopify, sneakPeekSubmit } from "@/lib/social/sneak-peek";

export const preferredRegion = "dub1";

/**
 * Winter Sneak Peek Submit. Saved first (the database is the record), answered, then sent to
 * Shopify after the response; /staff/api/cron retries anything Shopify couldn't take.
 */
export const POST = handler(async (req: Request) => {
  const body = await readJson(
    req,
    z.object({
      p: z.string().max(64).optional(),
      firstName: z.string().max(120).optional(),
      email: z.string().max(254).optional(),
      phone: z.string().max(40).optional(),
    }),
    1024,
  );
  const d = await db();
  const { id, firstName } = await sneakPeekSubmit(d, body, clientIp(req));
  after(() => sendSneakPeekToShopify(d, id));
  return json({ ok: true, firstName });
});
