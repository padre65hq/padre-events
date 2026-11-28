import { z } from "zod";

import { clearAttempts, defaultSpace, ensureTeam, passwordMatches, reserveAttempt, startSession } from "@/lib/popup-staff/auth";
import { sdb } from "@/lib/popup-staff/db";
import { TEAM_ID } from "@/lib/popup-staff/demo";
import { clientIp, handler, HttpError, json, readJson } from "@/lib/social/http";
import { hashIp } from "@/lib/social/secrets";

export const preferredRegion = "dub1";

/**
 * The app password. Right once and this phone stays signed in for a year.
 * Wrong guesses: 8 per connection per 15 minutes, 60 across everyone.
 */
export const POST = handler(async (req: Request) => {
  const { password } = await readJson(req, z.object({ password: z.string().max(100) }), 256);
  const d = await sdb();
  const ip = hashIp(clientIp(req));
  if (!(await reserveAttempt(d, ip))) {
    throw new HttpError(429, "locked", "Too many tries. Wait 15 minutes.");
  }
  if (!passwordMatches(password.trim())) throw new HttpError(401, "bad_password", "Wrong password.");
  await clearAttempts(d, ip);
  const space = defaultSpace();
  await ensureTeam(d, space);
  await startSession(d, space, TEAM_ID);
  return json({ ok: true });
});
