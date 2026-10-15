import "server-only";

import type { Db } from "./db";
import { HttpError } from "./http";
import { checkPassword, hashIp, hashPassword, hashToken, newSessionToken, randomId } from "./secrets";
import { audit, startAdminSession } from "./session";
import { clear, recordAuthEvent, reserve } from "./throttle";

/**
 * Admin accounts: one per person, created by invite.
 *
 *   invite link (48 h, single use) → choose a password → signed in.
 *   Afterwards: email + password → a twelve-hour admin session.
 *
 * Password only, by the owner's decision (15 Oct 2026), which reverses the
 * brief's preferred password + authenticator app. What still protects it:
 * passwords are scrypt-hashed with the server pepper, and wrong attempts are
 * throttled per email and per IP (5 per 15 minutes, escalating lockouts).
 * The TOTP code (totp.ts) and its columns are kept, unused, so a second
 * factor can be switched back on without a schema change.
 *
 * A guest code can never reach any of this.
 */

const INVITE_HOURS = 48;

/** Creates the admin if needed and returns a fresh invite path. Any older unused invite stops working. */
export async function createInvite(d: Db, email: string, name: string, byAdmin: string | null) {
  const addr = email.trim().toLowerCase();
  return d.tx(async (t) => {
    const [existing] = await t.query<{ id: string }>(`select id from social.admins where email = $1`, [addr]);
    const adminId = existing?.id ?? randomId();
    if (!existing) {
      await t.query(
        `insert into social.admins (id, email, display_name, password_hash) values ($1, $2, $3, '!')`,
        [adminId, addr, name.trim()],
      );
    }
    await t.query(`update social.admin_invites set used_at = now() where admin_id = $1 and used_at is null`, [adminId]);
    const { token, hash } = newSessionToken();
    await t.query(
      `insert into social.admin_invites (id, admin_id, token_hash, expires_at)
       values ($1, $2, $3, now() + make_interval(hours => $4::int))`,
      [randomId(), adminId, hash, INVITE_HOURS],
    );
    await audit(t, byAdmin, "admin_invited", "admin", adminId, { email: addr });
    return { adminId, path: `/social/admin/setup?t=${token}` };
  });
}

async function inviteFor(d: Db, token: string) {
  if (!token || token.length > 100) throw new HttpError(400, "bad_invite", "This invite link is not valid.");
  const [row] = await d.query<{ invite_id: string; admin_id: string; email: string; display_name: string }>(
    `select i.id as invite_id, a.id as admin_id, a.email, a.display_name
       from social.admin_invites i join social.admins a on a.id = i.admin_id
      where i.token_hash = $1 and i.used_at is null and i.expires_at > now() and a.disabled_at is null`,
    [hashToken(token)],
  );
  if (!row) throw new HttpError(410, "invite_expired", "This invite link has expired or been used. Ask for a new one.");
  return row;
}

/** Step 1 of setup: confirms the link is good and says whose account it is. */
export async function beginSetup(d: Db, token: string) {
  const inv = await inviteFor(d, token);
  return { email: inv.email, name: inv.display_name };
}

export function passwordProblem(password: string): string | null {
  if (!password) return "Enter a password.";
  if (password.length > 200) return "That password is too long.";
  return null;
}

/** Step 2: the chosen password switches the account on and signs in. */
export async function finishSetup(d: Db, token: string, password: string, ip: string) {
  const v = await reserve(d, "admin", `invite:${hashToken(token)}`);
  if (!v.ok) throw new HttpError(429, "locked", "Too many attempts. Try again later.");
  const inv = await inviteFor(d, token);
  const problem = passwordProblem(password);
  if (problem) throw new HttpError(400, "bad_password", problem);

  await d.tx(async (t) => {
    const used = await t.query(
      `update social.admin_invites set used_at = now() where id = $1 and used_at is null returning id`,
      [inv.invite_id],
    );
    if (!used.length) throw new HttpError(410, "invite_expired", "This invite link has already been used.");
    await t.query(`update social.admins set password_hash = $2 where id = $1`, [inv.admin_id, await hashPassword(password)]);
    // A new setup ends every older admin session for this person.
    await t.query(`update social.sessions set revoked_at = now() where admin_id = $1 and revoked_at is null`, [inv.admin_id]);
    await audit(t, inv.admin_id, "admin_setup_completed", "admin", inv.admin_id);
    await startAdminSession(t, inv.admin_id, false);
  });
  await recordAuthEvent(d, "admin_setup", null, hashIp(ip));
}

export async function signIn(d: Db, email: string, password: string, ip: string) {
  const ipHash = hashIp(ip);
  const addr = email.trim().toLowerCase();
  for (const [scope, key] of [["ip", ipHash], ["admin", `email:${addr}`]] as const) {
    const v = await reserve(d, scope, key);
    if (!v.ok) throw new HttpError(429, "locked", `Too many attempts. Try again in ${Math.ceil(v.retryAfterSec / 60)} minutes.`);
  }
  const [row] = await d.query<{ id: string; password_hash: string }>(
    `select id, password_hash from social.admins where email = $1 and disabled_at is null`,
    [addr],
  );
  // Same work and the same answer whether or not the account exists.
  const ok = await checkPassword(password, row?.password_hash ?? "scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAA");
  if (!row || row.password_hash === "!" || !ok) {
    await recordAuthEvent(d, "admin_fail", null, ipHash);
    throw new HttpError(401, "wrong_password", "Email or password not recognised.");
  }
  await d.tx(async (t) => {
    await clear(t, "admin", `email:${addr}`);
    await audit(t, row.id, "admin_signed_in", "admin", row.id);
    await startAdminSession(t, row.id, false);
  });
}
