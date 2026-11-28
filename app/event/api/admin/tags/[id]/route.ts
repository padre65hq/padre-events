import { z } from "zod";

import { moveTagDot, removeTag, setLabelOffset } from "@/lib/social/admin-photos";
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

/**
 * Moves the tag's label box, {kind, dx, dy}, or its dot, {kind, x, y}.
 * Both as fractions of the photo.
 */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "not_found");
  const kind = z.enum(["person", "product"]);
  const body = await readJson(
    req,
    z.union([
      z.object({ kind, dx: z.number().min(-1).max(1), dy: z.number().min(-1).max(1) }),
      z.object({ kind, x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
    ]),
    256,
  );
  const d = await db();
  if ("x" in body) await moveTagDot(d, admin.adminId, body.kind, id, body.x, body.y);
  else await setLabelOffset(d, admin.adminId, body.kind, id, body.dx, body.dy);
  return json({ ok: true });
});
