import { deleteOwnComment } from "@/lib/social/comments";
import { db } from "@/lib/social/db";
import { assertSameOrigin, handler, json } from "@/lib/social/http";
import { requirePhotoGuest } from "@/lib/social/photos-live";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = handler(async (req: Request, ctx: Ctx) => {
  assertSameOrigin(req);
  const g = await requirePhotoGuest();
  const { id } = await ctx.params;
  await deleteOwnComment(await db(), id, g.guestId);
  return json({ ok: true });
});
