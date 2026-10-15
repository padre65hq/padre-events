import { z } from "zod";

import { removeTag, setLabelOffset } from "@/lib/social/admin-photos";
import { db } from "@/lib/social/db";
import { assertSameOrigin, handler, HttpError, json, readJson } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = handler(async (req: Request, ctx: Ctx) => {
  assertSameOrigin(req);
  const admin = await requireAdmin();
  const { id } = await ctx.params;
  const kind = new URL(req.url).searchParams.get("kind");
  if (!/^[0-9a-f-]{36}$/i.test(id) || (kind !== "person" && kind !== "product")) throw new HttpError(404, "not_found");
  await removeTag(await db(), admin.adminId, kind, id);
  return json({ ok: true });
});

/** Moves the tag's label box: {kind, dx, dy} as fractions of the photo. */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "not_found");
  const body = await readJson(
    req,
    z.object({ kind: z.enum(["person", "product"]), dx: z.number().min(-1).max(1), dy: z.number().min(-1).max(1) }),
    256,
  );
  await setLabelOffset(await db(), admin.adminId, body.kind, id, body.dx, body.dy);
  return json({ ok: true });
});
