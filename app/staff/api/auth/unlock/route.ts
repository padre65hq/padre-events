import { z } from "zod";

import { defaultSpace, ensureTeam, reserveAttempt, startSession } from "@/lib/popup-staff/auth";
import { sdb } from "@/lib/popup-staff/db";
import { TEAM_ID } from "@/lib/popup-staff/demo";
import { clientIp, handler, HttpError, json, readJson } from "@/lib/social/http";
import { hashIp, safeEqualStr } from "@/lib/social/secrets";

export const preferredRegion = "dub1";

/** Sets this device up with the private key from the setup link. */
export const POST = handler(async (req: Request) => {
  const { key } = await readJson(req, z.object({ key: z.string().max(200) }), 512);
  const d = await sdb();
  if (!(await reserveAttempt(d, hashIp(clientIp(req))))) {
    throw new HttpError(429, "locked", "Too many tries. Wait 15 minutes.");
  }
  const expected = process.env.STAFF_DEVICE_KEY;
  if (!expected || expected.length < 24 || !safeEqualStr(key, expected)) {
    throw new HttpError(403, "bad_key", "This setup link isn't right.");
  }
  const space = defaultSpace();
  await ensureTeam(d, space);
  await startSession(d, space, TEAM_ID);
  return json({ ok: true });
});
