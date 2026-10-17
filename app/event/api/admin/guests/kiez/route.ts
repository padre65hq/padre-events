import { z } from "zod";

import { commitKiez, previewKiez } from "@/lib/social/admin-guests";
import { db } from "@/lib/social/db";
import { handler, json, readJson } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview") }),
  z.object({ action: z.literal("commit"), decisions: z.record(z.string().max(200), z.string().max(60)) }),
]);

/** Sync guests from the Kiez RSVPs sheet: preview first, then commit with the admin's choices. */
export const POST = handler(async (req: Request) => {
  const admin = await requireAdmin();
  const body = await readJson(req, Body, 200_000);
  const d = await db();
  if (body.action === "preview") return json(await previewKiez(d));
  return json(await commitKiez(d, admin.adminId, body.decisions));
});
