import { db } from "@/lib/social/db";
import { photoDetail } from "@/lib/social/gallery";
import { handler, json } from "@/lib/social/http";
import { requireGuest } from "@/lib/social/session";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handler(async (req: Request, ctx: Ctx) => {
  const g = await requireGuest();
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const tab = url.searchParams.get("tab") === "yours" ? "yours" : "all";
  return json(await photoDetail(await db(), g.guestId, id, tab, url.searchParams.get("snap")));
});
