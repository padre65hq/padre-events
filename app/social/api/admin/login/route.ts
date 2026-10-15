import { z } from "zod";

import { passwordStep } from "@/lib/social/admin-auth";
import { db } from "@/lib/social/db";
import { clientIp, handler, json, readJson } from "@/lib/social/http";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const POST = handler(async (req: Request) => {
  const body = await readJson(req, z.object({ email: z.string().max(254), password: z.string().max(200) }), 1024);
  await passwordStep(await db(), body.email, body.password, clientIp(req));
  return json({ next: "code" });
});
