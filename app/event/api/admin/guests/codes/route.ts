import { z } from "zod";

import { issueCodes } from "@/lib/social/admin-guests";
import { db } from "@/lib/social/db";
import { handler, json, readJson } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/** Returns plaintext codes exactly once. Nothing here is logged. */
export const POST = handler(async (req: Request) => {
  const admin = await requireAdmin();
  const body = await readJson(
    req,
    z.object({ guestIds: z.array(z.uuid()).max(2000), mode: z.enum(["missing", "reset"]) }),
    120_000,
  );
  return json({ codes: await issueCodes(await db(), admin.adminId, body.guestIds, body.mode) });
});
