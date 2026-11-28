import { z } from "zod";

import { db } from "@/lib/social/db";
import { clientIp, handler, json, readJson } from "@/lib/social/http";
import { mailConfigured } from "@/lib/social/mail";
import { loginWithEmailCode } from "@/lib/social/member-code";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/** Member sign-in (club.padre65.com/v2): email + the member's own 4-6 digit code. */
export const POST = handler(async (req: Request) => {
  const body = await readJson(req, z.object({ email: z.string().max(254), code: z.string().max(8) }), 512);
  return json(await loginWithEmailCode(await db(), body.email, body.code, clientIp(req)));
});

/** Tells the page whether "Forgot your code?" can email a link yet. */
export const GET = handler(async () => json({ mail: mailConfigured() }));
