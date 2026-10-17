import { db } from "@/lib/social/db";
import { handler, json } from "@/lib/social/http";
import { requirePhotoGuest } from "@/lib/social/photos-live";
import { myUploads } from "@/lib/social/uploads";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const GET = handler(async () => {
  const g = await requirePhotoGuest();
  return json({ uploads: await myUploads(await db(), g.guestId) });
});
