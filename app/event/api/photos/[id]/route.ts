import { db } from "@/lib/social/db";
import { photoDetail } from "@/lib/social/gallery";
import { handler, json } from "@/lib/social/http";
import { requirePhotoGuest } from "@/lib/social/photos-live";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handler(async (req: Request, ctx: Ctx) => {
  const g = await requirePhotoGuest();
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const tab = url.searchParams.get("tab") === "yours" ? "yours" : "all";
  return json(await photoDetail(await db(), g.guestId, id, tab, url.searchParams.get("snap")));
});
