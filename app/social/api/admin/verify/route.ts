import { z } from "zod";

import { codeStep } from "@/lib/social/admin-auth";
import { db } from "@/lib/social/db";
import { handler, HttpError, json, readJson } from "@/lib/social/http";
import { pendingAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const POST = handler(async (req: Request) => {
  const { code } = await readJson(req, z.object({ code: z.string().max(10) }), 256);
  const pending = await pendingAdmin();
  if (!pending) throw new HttpError(401, "admin_signed_out", "That took too long. Sign in again.");
  await codeStep(await db(), pending.sessionId, pending.adminId, code.replace(/\s/g, ""));
  return json({ ok: true });
});
