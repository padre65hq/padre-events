import { z } from "zod";

import { db } from "@/lib/social/db";
import { findForLogin } from "@/lib/social/guests";
import { clientIp, handler, HttpError, json, readJson } from "@/lib/social/http";
import { hashIp } from "@/lib/social/secrets";
import { reserve } from "@/lib/social/throttle";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/** Public name finder. POST so the typed name never lands in a URL or access log. */
export const POST = handler(async (req: Request) => {
  const { q } = await readJson(req, z.object({ q: z.string().max(60) }), 512);
  const d = await db();
  const verdict = await reserve(d, "lookup", hashIp(clientIp(req)));
  if (!verdict.ok) throw new HttpError(429, "slow_down", "Too many searches. Wait a moment.");
  return json({ results: await findForLogin(d, q) });
});
