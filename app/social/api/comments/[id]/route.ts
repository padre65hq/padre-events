import { deleteOwnComment } from "@/lib/social/comments";
import { db } from "@/lib/social/db";
import { assertSameOrigin, handler, json } from "@/lib/social/http";
import { requireGuest } from "@/lib/social/session";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = handler(async (req: Request, ctx: Ctx) => {
  assertSameOrigin(req);
  const g = await requireGuest();
  const { id } = await ctx.params;
  await deleteOwnComment(await db(), id, g.guestId);
  return json({ ok: true });
});
