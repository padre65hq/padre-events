import { z } from "zod";

import { db } from "@/lib/social/db";
import { assertVisible } from "@/lib/social/gallery";
import { handler, json, readJson } from "@/lib/social/http";
import { notifyPhotoLike } from "@/lib/social/notify";
import { requirePhotoGuest } from "@/lib/social/photos-live";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Sets the like state rather than toggling it, so a retried or doubled request
 * lands in the same place. The primary key allows one like per guest.
 */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  const g = await requirePhotoGuest();
  const { id } = await ctx.params;
  const { liked } = await readJson(req, z.object({ liked: z.boolean() }), 256);
  const d = await db();
  await assertVisible(d, id);
  if (liked) {
    const added = await d.query(`insert into social.likes (photo_id, guest_id) values ($1, $2) on conflict do nothing returning photo_id`, [
      id,
      g.guestId,
    ]);
    if (added.length) await notifyPhotoLike(d, id, g.guestId);
  } else {
    await d.query(`delete from social.likes where photo_id = $1 and guest_id = $2`, [id, g.guestId]);
  }
  const [row] = await d.query<{ n: number }>(`select count(*)::int as n from social.likes where photo_id = $1`, [id]);
  return json({ liked, likes: row.n });
});
