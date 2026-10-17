import { z } from "zod";

import { listProducts, saveProduct } from "@/lib/social/admin-photos";
import { db } from "@/lib/social/db";
import { handler, json, readJson } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const GET = handler(async () => {
  await requireAdmin();
  return json({ products: await listProducts(await db()) });
});

/** Create or update, keyed by the product ID. */
export const POST = handler(async (req: Request) => {
  const admin = await requireAdmin();
  const body = await readJson(
    req,
    z.object({ id: z.string().trim().toLowerCase().max(64), name: z.string().max(120), url: z.string().trim().max(500), active: z.boolean() }),
    2048,
  );
  await saveProduct(await db(), admin.adminId, body);
  return json({ ok: true });
});
