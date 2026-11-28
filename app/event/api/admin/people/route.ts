import { z } from "zod";

import { createGuestFromName } from "@/lib/social/admin-guests";
import { searchGuestsForTagging } from "@/lib/social/admin-photos";
import { db } from "@/lib/social/db";
import { handler, json, readJson } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const GET = handler(async (req: Request) => {
  await requireAdmin();
  const q = (new URL(req.url).searchParams.get("q") ?? "").slice(0, 60);
  return json({ results: await searchGuestsForTagging(await db(), q) });
});

/** Creates a new guest profile from a typed name (for tagging someone not on the list yet). */
export const POST = handler(async (req: Request) => {
  const admin = await requireAdmin();
  const { name } = await readJson(req, z.object({ name: z.string().max(140) }), 512);
  return json(await createGuestFromName(await db(), admin.adminId, name));
});
