import { z } from "zod";

import { db } from "@/lib/social/db";
import { clientIp, handler, json, readJson } from "@/lib/social/http";
import { sneakPeekWelcome } from "@/lib/social/sneak-peek";

export const preferredRegion = "dub1";

/**
 * club.padre65.com/sneak-peek?p=<Klaviyo profile ID>: who is this? Answers only a first name
 * and, when a phone is on file, its last two digits. POST so the ID stays out of access logs.
 */
export const POST = handler(async (req: Request) => {
  const body = await readJson(req, z.object({ p: z.string().max(64) }), 256);
  return json(await sneakPeekWelcome(await db(), body.p, clientIp(req)));
});
