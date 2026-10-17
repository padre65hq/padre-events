import { db } from "@/lib/social/db";
import { assertSameOrigin, handler, HttpError, json } from "@/lib/social/http";
import { requirePhotoGuest } from "@/lib/social/photos-live";
import { withdraw } from "@/lib/social/uploads";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

/** Withdraw one of your own unpublished uploads. */
export const DELETE = handler(async (req: Request, ctx: Ctx) => {
  assertSameOrigin(req);
  const g = await requirePhotoGuest();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "not_found");
  await withdraw(await db(), g.guestId, id);
  return json({ ok: true });
});
