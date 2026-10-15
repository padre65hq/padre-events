import { z } from "zod";

import { beginSetup, finishSetup } from "@/lib/social/admin-auth";
import { db } from "@/lib/social/db";
import { clientIp, handler, json, readJson } from "@/lib/social/http";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/** POST {token} shows the QR code; POST {token, password, code} completes setup. */
const Body = z.object({
  token: z.string().max(100),
  password: z.string().max(200).optional(),
  code: z.string().max(10).optional(),
});

export const POST = handler(async (req: Request) => {
  const body = await readJson(req, Body, 1024);
  const d = await db();
  if (body.password === undefined) return json(await beginSetup(d, body.token));
  await finishSetup(d, body.token, body.password, (body.code ?? "").replace(/\s/g, ""), clientIp(req));
  return json({ ok: true });
});
