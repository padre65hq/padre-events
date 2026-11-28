import { z } from "zod";

import { db } from "@/lib/social/db";
import { clientIp, handler, json, readJson } from "@/lib/social/http";
import { emailMemberCodeLink } from "@/lib/social/member-code";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/** "Forgot your code?": emails a set-code link if the address belongs to a member. */
export const POST = handler(async (req: Request) => {
  const body = await readJson(req, z.object({ email: z.string().trim().max(254).pipe(z.email()) }), 512);
  await emailMemberCodeLink(await db(), body.email, clientIp(req));
  return json({ ok: true });
});
