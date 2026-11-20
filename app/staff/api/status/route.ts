import { openAccess } from "@/lib/popup-staff/auth";
import { sdb } from "@/lib/popup-staff/db";
import { describe, getSettings } from "@/lib/popup-staff/sync";
import { handler, json } from "@/lib/social/http";

export const preferredRegion = "dub1";

export const GET = handler(async () => {
  const s = await openAccess();
  return json(describe(s.space, await getSettings(await sdb(), s.space)));
});
