import { z } from "zod";

import { db } from "@/lib/social/db";
import { assertVisible } from "@/lib/social/gallery";
import { handler, json, readJson } from "@/lib/social/http";
import { requirePhotoGuest } from "@/lib/social/photos-live";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Records intent only. The browser can't tell whether anything was actually
 * posted to Instagram or saved to Photos, so nothing claims it was.
 *   instagram  the share sheet opened for "Add to Instagram"  → share_intents
 *   save       "Save image" was used                          → download_events
 */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  const g = await requirePhotoGuest();
  const { id } = await ctx.params;
  const { action } = await readJson(req, z.object({ action: z.enum(["instagram", "save"]) }), 256);
  const d = await db();
  await assertVisible(d, id);
  if (action === "instagram") {
    await d.query(`insert into social.share_intents (photo_id, guest_id, method) values ($1, $2, 'share_sheet')`, [id, g.guestId]);
  } else {
    await d.query(`insert into social.download_events (photo_id, guest_id) values ($1, $2)`, [id, g.guestId]);
  }
  return json({ ok: true });
});
