import { db } from "@/lib/social/db";
import { handler, json } from "@/lib/social/http";
import { photosLive } from "@/lib/social/photos-live";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

/**
 * Public and read-only: whether the photos are live, nothing else. The club
 * page asks this to choose between its coming-soon popup and sign-in. Any
 * origin may read it (a single boolean, no cookies), so the club page can call
 * it from its own host.
 */
export const GET = handler(async () =>
  json({ photosLive: await photosLive(await db()) }, { headers: { "Access-Control-Allow-Origin": "*" } }),
);
