import { z } from "zod";

import { allowSend, openAccess } from "@/lib/popup-staff/auth";
import { sdb } from "@/lib/popup-staff/db";
import { actOnRequest } from "@/lib/popup-staff/records";
import { clientIp, handler, HttpError, json, readJson } from "@/lib/social/http";
import { hashIp } from "@/lib/social/secrets";

export const preferredRegion = "dub1";

type Ctx = { params: Promise<{ id: string }> };

/** Status changes only. Nothing here reserves, decrements or touches Shopify. */
export const POST = handler(async (req: Request, ctx: Ctx) => {
  const s = await openAccess();
  const id = z.uuid().safeParse((await ctx.params).id);
  if (!id.success) throw new HttpError(404, "not_found", "Request not found.");
  const { action } = await readJson(
    req,
    z.object({ action: z.enum(["claim", "release", "fulfil", "not_found", "cancel"]) }),
    128,
  );
  const d = await sdb();
  await allowSend(d, hashIp(clientIp(req)), "request-action", 120, 10);
  return json({ request: await actOnRequest(d, s, id.data, action) });
});
