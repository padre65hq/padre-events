import { z } from "zod";

import { requireStaff } from "@/lib/popup-staff/auth";
import { sdb } from "@/lib/popup-staff/db";
import { describe, getSettings, refreshNow } from "@/lib/popup-staff/sync";
import { handler, json, readJson } from "@/lib/social/http";

export const preferredRegion = "dub1";
export const maxDuration = 60;

/** "Refresh now" (catalogue too when asked). Refuses politely if a sync is already running. */
export const POST = handler(async (req: Request) => {
  const s = await requireStaff("manager");
  const { catalogue } = await readJson(req, z.object({ catalogue: z.boolean().default(false) }), 128);
  const result = await refreshNow(s.space, { catalogue });
  return json({ result, status: describe(s.space, await getSettings(await sdb(), s.space)) });
});
