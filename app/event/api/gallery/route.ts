import { db } from "@/lib/social/db";
import { galleryPage, taggedCount } from "@/lib/social/gallery";
import { handler, json } from "@/lib/social/http";
import { requirePhotoGuest } from "@/lib/social/photos-live";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const GET = handler(async (req: Request) => {
  const g = await requirePhotoGuest();
  const url = new URL(req.url);
  const tab = url.searchParams.get("tab") === "yours" ? "yours" : "all";
  const page = Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1;
  const d = await db();
  const data = await galleryPage(d, g.guestId, tab, page, url.searchParams.get("snap"));
  return json({ ...data, taggedTotal: tab === "yours" ? data.total : await taggedCount(d, g.guestId) });
});
