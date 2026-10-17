import { z } from "zod";

import { likeComment } from "@/lib/social/comments";
import { db } from "@/lib/social/db";
import { handler, json, readJson } from "@/lib/social/http";
import { requirePhotoGuest } from "@/lib/social/photos-live";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

export const POST = handler(async (req: Request, ctx: Ctx) => {
  const g = await requirePhotoGuest();
  const { id } = await ctx.params;
  const { liked } = await readJson(req, z.object({ liked: z.boolean() }), 256);
  return json(await likeComment(await db(), id, g.guestId, liked));
});
