import { importShopProducts } from "@/lib/social/admin-photos";
import { db } from "@/lib/social/db";
import { assertSameOrigin, handler, json } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";
export const maxDuration = 60;

/** Adds any padre65.com product not yet listed. Existing ones are left alone. */
export const POST = handler(async (req: Request) => {
  assertSameOrigin(req);
  const admin = await requireAdmin();
  return json(await importShopProducts(await db(), admin.adminId));
});
