import { listRequests } from "@/lib/social/admin-guests";
import { db } from "@/lib/social/db";
import { handler, json } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const GET = handler(async () => {
  await requireAdmin();
  return json({ requests: await listRequests(await db()) });
});
