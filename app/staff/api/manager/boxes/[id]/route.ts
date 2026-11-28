import { z } from "zod";

import { requireStaff } from "@/lib/popup-staff/auth";
import { sdb } from "@/lib/popup-staff/db";
import { BoxInput, deleteBox, listBoxes, saveBox } from "@/lib/popup-staff/records";
import { handler, HttpError, json, readJson } from "@/lib/social/http";

export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };
async function idOf(ctx: Ctx) {
  const p = z.uuid().safeParse((await ctx.params).id);
  if (!p.success) throw new HttpError(404, "not_found");
  return p.data;
}

export const PATCH = handler(async (req: Request, ctx: Ctx) => {
  const s = await requireStaff("manager");
  const body = await readJson(req, BoxInput, 1024);
  const d = await sdb();
  await saveBox(d, s.space, await idOf(ctx), body);
  return json({ boxes: await listBoxes(d, s.space) });
});

/** Deleting a box unassigns its variants (they show "Box not assigned"). */
export const DELETE = handler(async (req: Request, ctx: Ctx) => {
  const s = await requireStaff("manager");
  await readJson(req, z.object({ confirm: z.literal(true) }), 64);
  const d = await sdb();
  await deleteBox(d, s.space, await idOf(ctx));
  return json({ boxes: await listBoxes(d, s.space) });
});
