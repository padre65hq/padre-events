import { z } from "zod";

import { approveRequest, rejectRequest } from "@/lib/social/admin-guests";
import { db } from "@/lib/social/db";
import { handler, HttpError, json, readJson } from "@/lib/social/http";
import { requireAdmin } from "@/lib/social/session";

// Run next to the database (Supabase, eu-west-1).
export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), linkGuestId: z.uuid().nullable().optional(), note: z.string().trim().max(500).optional() }),
  z.object({ action: z.literal("reject"), note: z.string().trim().max(500).optional() }),
]);

export const POST = handler(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "not_found");
  const body = await readJson(req, Body, 2048);
  const d = await db();
  if (body.action === "approve") {
    return json(await approveRequest(d, admin.adminId, id, body.linkGuestId ?? null, body.note || null));
  }
  await rejectRequest(d, admin.adminId, id, body.note || null);
  return json({ ok: true });
});
