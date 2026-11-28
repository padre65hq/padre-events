import { z } from "zod";

import { beginSetup, finishSetup } from "@/lib/social/admin-auth";
import { db } from "@/lib/social/db";
import { clientIp, handler, json, readJson } from "@/lib/social/http";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/** POST {token} checks the link; POST {token, password} completes setup. */
const Body = z.object({ token: z.string().max(100), password: z.string().max(200).optional() });

export const POST = handler(async (req: Request) => {
  const body = await readJson(req, Body, 1024);
  const d = await db();
  if (body.password === undefined) return json(await beginSetup(d, body.token));
  await finishSetup(d, body.token, body.password, clientIp(req));
  return json({ ok: true });
});
