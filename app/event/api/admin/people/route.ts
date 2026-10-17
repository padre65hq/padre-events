import { searchGuestsForTagging } from "@/lib/social/admin-photos";
import { db } from "@/lib/social/db";
import { handler, json } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const GET = handler(async (req: Request) => {
  await requireAdmin();
  const q = (new URL(req.url).searchParams.get("q") ?? "").slice(0, 60);
  return json({ results: await searchGuestsForTagging(await db(), q) });
});
