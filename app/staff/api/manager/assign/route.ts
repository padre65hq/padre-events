import { z } from "zod";

import { requireStaff } from "@/lib/popup-staff/auth";
import { sdb } from "@/lib/popup-staff/db";
import { assignBox } from "@/lib/popup-staff/records";
import { handler, json, readJson } from "@/lib/social/http";

export const preferredRegion = "dub1";

/** Whole product in one action, or individual variants as overrides. boxId null = unassign. */
const Body = z.union([
  z.object({ productId: z.string().min(1).max(100), boxId: z.uuid().nullable() }),
  z.object({ variantIds: z.array(z.string().min(1).max(100)).min(1).max(250), boxId: z.uuid().nullable() }),
]);

export const POST = handler(async (req: Request) => {
  const s = await requireStaff("manager");
  const body = await readJson(req, Body, 32_768);
  const target = "productId" in body ? { productId: body.productId } : { variantIds: body.variantIds };
  const n = await assignBox(await sdb(), s.space, s.staffId, target, body.boxId);
  return json({ ok: true, variants: n });
});
