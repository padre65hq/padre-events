import { db } from "@/lib/social/db";
import { handler, json } from "@/lib/social/http";
import { requireGuest } from "@/lib/social/session";
import { myUploads } from "@/lib/social/uploads";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const GET = handler(async () => {
  const g = await requireGuest();
  return json({ uploads: await myUploads(await db(), g.guestId) });
});
