import { db } from "@/lib/social/db";
import { assertVisible } from "@/lib/social/gallery";
import { assertSameOrigin, handler, json } from "@/lib/social/http";
import { requirePhotoGuest } from "@/lib/social/photos-live";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

/** Sent after the detail view has been visible for three seconds. First view only. */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  assertSameOrigin(req);
  const g = await requirePhotoGuest();
  const { id } = await ctx.params;
  const d = await db();
  await assertVisible(d, id);
  await d.query(`insert into social.qualified_views (photo_id, guest_id) values ($1, $2) on conflict do nothing`, [
    id,
    g.guestId,
  ]);
  return json({ ok: true });
});
