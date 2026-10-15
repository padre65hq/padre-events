import "server-only";

import type { Db } from "./db";
import { HttpError } from "./http";
import { burnVerifierTime, checkCodeVerifier, CODE_PATTERN, hashIp } from "./secrets";
import { startGuestSession } from "./session";
import { clear, POLICIES, recordAuthEvent, reserve, underAttack } from "./throttle";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function locked(retryAfterSec: number): never {
  const mins = Math.max(1, Math.ceil(retryAfterSec / 60));
  throw new HttpError(429, "locked", `Too many attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`, {
    retryAfterSec,
  });
}

/**
 * Code sign-in. Order matters:
 *   1. reserve an attempt for the IP, then for the guest (atomic, persistent);
 *   2. check the code (scrypt, peppered, bound to the guest id);
 *   3. on success clear the guest's counter and start a 30-day session.
 * An unknown guest id costs the same time as a wrong code.
 */
export async function loginWithCode(d: Db, guestId: string, code: string, ip: string) {
  if (!UUID.test(guestId) || !CODE_PATTERN.test(code)) {
    throw new HttpError(400, "invalid", "Enter the four-digit code.");
  }
  const ipHash = hashIp(ip);

  const ipVerdict = await reserve(d, "ip", ipHash);
  if (!ipVerdict.ok) locked(ipVerdict.retryAfterSec);

  const policy = (await underAttack(d)) ? { ...POLICIES.guest, limit: 3 } : POLICIES.guest;
  const guestVerdict = await reserve(d, "guest", guestId, policy);
  if (!guestVerdict.ok) locked(guestVerdict.retryAfterSec);

  const [row] = await d.query<{ verifier: string; version: number; status: string }>(
    `select v.verifier, v.version, g.status from social.code_verifiers v
       join social.guests g on g.id = v.guest_id where v.guest_id = $1`,
    [guestId],
  );

  const ok = row ? await checkCodeVerifier(guestId, code, row.verifier) : (await burnVerifierTime(), false);
  if (!ok || !row) {
    await recordAuthEvent(d, "code_fail", row ? guestId : null, ipHash);
    throw new HttpError(401, "wrong_code", "That code doesn't match. Check it and try again.");
  }
  if (row.status !== "active") {
    throw new HttpError(403, "suspended", "This profile is not active. Contact info@padre65.com.");
  }

  await clear(d, "guest", guestId);
  await recordAuthEvent(d, "code_ok", guestId, ipHash);
  await d.query(
    `update social.guest_private set first_login_at = coalesce(first_login_at, now()), last_login_at = now()
      where guest_id = $1`,
    [guestId],
  );
  await startGuestSession(d, guestId, row.version);
}
