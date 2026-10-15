import { z } from "zod";

import { listComments, postComment } from "@/lib/social/comments";
import { db } from "@/lib/social/db";
import { assertVisible } from "@/lib/social/gallery";
import { handler, json, readJson } from "@/lib/social/http";
import { requireGuest } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handler(async (req: Request, ctx: Ctx) => {
  const g = await requireGuest();
  const { id } = await ctx.params;
  const d = await db();
  await assertVisible(d, id);
  return json(await listComments(d, id, g.guestId, new URL(req.url).searchParams.get("cursor")));
});

const Body = z.object({
  body: z.string().max(4000),
  requestId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
});

export const POST = handler(async (req: Request, ctx: Ctx) => {
  const g = await requireGuest();
  const { id } = await ctx.params;
  const body = await readJson(req, Body, 12_000);
  const d = await db();
  await assertVisible(d, id);
  return json(await postComment(d, id, g.guestId, body.body, body.requestId));
});
