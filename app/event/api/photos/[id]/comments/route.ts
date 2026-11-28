import { z } from "zod";

import { listComments, listReplies, postComment } from "@/lib/social/comments";
import { db } from "@/lib/social/db";
import { assertVisible } from "@/lib/social/gallery";
import { handler, json, readJson } from "@/lib/social/http";
import { requirePhotoGuest } from "@/lib/social/photos-live";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

/** ?cursor= pages top-level comments; ?thread= returns every reply in one thread. */
export const GET = handler(async (req: Request, ctx: Ctx) => {
  const g = await requirePhotoGuest();
  const { id } = await ctx.params;
  const d = await db();
  await assertVisible(d, id);
  const q = new URL(req.url).searchParams;
  const thread = q.get("thread");
  if (thread) return json(await listReplies(d, id, thread, g.guestId));
  return json(await listComments(d, id, g.guestId, q.get("cursor")));
});

const Body = z.object({
  body: z.string().max(4000),
  requestId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  parentId: z.uuid().nullable().optional(),
});

export const POST = handler(async (req: Request, ctx: Ctx) => {
  const g = await requirePhotoGuest();
  const { id } = await ctx.params;
  const body = await readJson(req, Body, 12_000);
  const d = await db();
  await assertVisible(d, id);
  return json(await postComment(d, id, g.guestId, body.body, body.requestId, body.parentId ?? null));
});
