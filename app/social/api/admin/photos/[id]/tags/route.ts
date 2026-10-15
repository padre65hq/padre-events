import { z } from "zod";

import { addPersonTag, addProductTag } from "@/lib/social/admin-photos";
import { db } from "@/lib/social/db";
import { handler, HttpError, json, readJson } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

const xy = { x: z.number().min(0).max(1), y: z.number().min(0).max(1) };
const Body = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), guestId: z.uuid(), ...xy }),
  z.object({ kind: z.literal("product"), productId: z.string().max(64), ...xy }),
]);

export const POST = handler(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "not_found");
  const body = await readJson(req, Body, 512);
  const d = await db();
  if (body.kind === "person") await addPersonTag(d, admin.adminId, id, body.guestId, body.x, body.y);
  else await addProductTag(d, admin.adminId, id, body.productId, body.x, body.y);
  return json({ ok: true });
});
