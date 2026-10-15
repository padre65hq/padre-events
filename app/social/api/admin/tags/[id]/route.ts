import { removeTag } from "@/lib/social/admin-photos";
import { db } from "@/lib/social/db";
import { assertSameOrigin, handler, HttpError, json } from "@/lib/social/http";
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
