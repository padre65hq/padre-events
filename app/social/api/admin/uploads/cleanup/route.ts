import { db } from "@/lib/social/db";
import { assertSameOrigin, handler, json } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";
import { cleanupAbandoned } from "@/lib/social/uploads";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const POST = handler(async (req: Request) => {
  assertSameOrigin(req);
  const admin = await requireAdmin();
  return json({ removed: await cleanupAbandoned(await db(), admin.adminId) });
});
