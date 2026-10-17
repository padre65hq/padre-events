import { z } from "zod";

import { db } from "@/lib/social/db";
import { handler, HttpError, json, readJson } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";
import { cancel, finalise } from "@/lib/social/uploads";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";
// A 25 MB photo is read, decoded and resized here.
export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };

/** Step 3 (finalise: check and process) or abandon. */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  await requireAdmin();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "not_found");
  const { action } = await readJson(req, z.object({ action: z.enum(["finalise", "cancel"]) }), 256);
  const d = await db();
  if (action === "cancel") {
    await cancel(d, id);
    return json({ ok: true });
  }
  return json(await finalise(d, id));
});
