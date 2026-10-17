import { z } from "zod";

import { createInvite } from "@/lib/social/admin-auth";
import { db } from "@/lib/social/db";
import { handler, json, readJson } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/** An admin can (re)invite an admin, e.g. one who has lost their phone. */
export const POST = handler(async (req: Request) => {
  const admin = await requireAdmin();
  const body = await readJson(
    req,
    z.object({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()), name: z.string().trim().min(1).max(60) }),
    1024,
  );
  const { path } = await createInvite(await db(), body.email, body.name, admin.adminId);
  return json({ path });
});
