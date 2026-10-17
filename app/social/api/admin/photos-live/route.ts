import { z } from "zod";

import { db } from "@/lib/social/db";
import { handler, json, readJson } from "@/lib/social/http";
import { photosLive, setPhotosLive } from "@/lib/social/photos-live";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

export const GET = handler(async () => {
  await requireAdmin();
  return json({ live: await photosLive(await db()) });
});

/** Switches the guest gallery on (live) or back to the coming-soon screen. */
export const POST = handler(async (req: Request) => {
  const admin = await requireAdmin();
  const { live } = await readJson(req, z.object({ live: z.boolean() }), 256);
  const d = await db();
  await setPhotosLive(d, admin.adminId, live);
  return json({ live: await photosLive(d) });
});
