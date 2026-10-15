import "server-only";

import QRCode from "qrcode";

import type { Db } from "./db";
import { HttpError } from "./http";
import { checkPassword, hashIp, hashPassword, hashToken, newSessionToken, randomId, seal, unseal } from "./secrets";
import { audit, startAdminSession } from "./session";
import { clear, recordAuthEvent, reserve } from "./throttle";
import { newTotpSecret, otpauthUri, verifyTotp } from "./totp";

/**
 * Admin accounts: one per person, created by invite.
 *
 *   invite link (48 h, single use) → choose a password → scan a QR code into
 *   an authenticator app → type one code to prove it works → signed in.
 *
 * Afterwards: email + password → a five-minute pending session → six-digit
 * code → a twelve-hour admin session. There is no password-only path, and a
 * guest code can never reach any of this.
 */

const INVITE_HOURS = 48;
export const MIN_PASSWORD = 12;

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
  const [row] = await d.query<{ invite_id: string; admin_id: string; email: string; display_name: string; totp_pending_enc: string | null }>(
    `select i.id as invite_id, a.id as admin_id, a.email, a.display_name, a.totp_pending_enc
       from social.admin_invites i join social.admins a on a.id = i.admin_id
      where i.token_hash = $1 and i.used_at is null and i.expires_at > now() and a.disabled_at is null`,
    [hashToken(token)],
  );
  if (!row) throw new HttpError(410, "invite_expired", "This invite link has expired or been used. Ask the other admin for a new one.");
  return row;
}

/** Step 1 of setup: shows the QR code. Re-opening the link shows the same secret. */
export async function beginSetup(d: Db, token: string) {
  const inv = await inviteFor(d, token);
  let secret = inv.totp_pending_enc ? unseal(inv.totp_pending_enc) : null;
  if (!secret) {
    secret = newTotpSecret();
    await d.query(`update social.admins set totp_pending_enc = $2 where id = $1`, [inv.admin_id, seal(secret)]);
  }
  const uri = otpauthUri(secret, inv.email);
  const qr = await QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#12100e", light: "#f4f1ea" } });
  return { email: inv.email, name: inv.display_name, qr, secret: secret.replace(/(.{4})/g, "$1 ").trim() };
}

export function passwordProblem(password: string, email: string): string | null {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (password.length > 200) return "That password is too long.";
  if (password.toLowerCase().includes(email.split("@")[0].toLowerCase())) return "Don’t include your email address in the password.";
  if (/^(.)\1+$/.test(password)) return "Choose a less predictable password.";
  return null;
}

/** Step 2: password plus a working code switches the account on and signs in. */
export async function finishSetup(d: Db, token: string, password: string, code: string, ip: string) {
  const v = await reserve(d, "admin", `invite:${hashToken(token)}`);
  if (!v.ok) throw new HttpError(429, "locked", "Too many attempts. Try again later.");
  const inv = await inviteFor(d, token);
  const problem = passwordProblem(password, inv.email);
  if (problem) throw new HttpError(400, "weak_password", problem);
  if (!inv.totp_pending_enc) throw new HttpError(400, "no_secret", "Reload this page and scan the code again.");
  const secret = unseal(inv.totp_pending_enc);
  const step = verifyTotp(secret, code);
  if (step === null) throw new HttpError(400, "wrong_code", "That code didn’t match. Check the app and try the current code.");

  await d.tx(async (t) => {
    const used = await t.query(
      `update social.admin_invites set used_at = now() where id = $1 and used_at is null returning id`,
      [inv.invite_id],
    );
    if (!used.length) throw new HttpError(410, "invite_expired", "This invite link has already been used.");
    await t.query(
      `update social.admins set password_hash = $2, totp_secret_enc = totp_pending_enc, totp_pending_enc = null,
         totp_enabled = true, totp_last_step = $3 where id = $1`,
      [inv.admin_id, await hashPassword(password), step],
    );
    // A new setup ends every older admin session for this person.
    await t.query(`update social.sessions set revoked_at = now() where admin_id = $1 and revoked_at is null`, [inv.admin_id]);
    await audit(t, inv.admin_id, "admin_setup_completed", "admin", inv.admin_id);
    await startAdminSession(t, inv.admin_id, false);
  });
  await recordAuthEvent(d, "admin_setup", null, hashIp(ip));
}

export async function passwordStep(d: Db, email: string, password: string, ip: string) {
  const ipHash = hashIp(ip);
  const addr = email.trim().toLowerCase();
  for (const [scope, key] of [["ip", ipHash], ["admin", `email:${addr}`]] as const) {
    const v = await reserve(d, scope, key);
    if (!v.ok) throw new HttpError(429, "locked", `Too many attempts. Try again in ${Math.ceil(v.retryAfterSec / 60)} minutes.`);
  }
  const [row] = await d.query<{ id: string; password_hash: string; totp_enabled: boolean }>(
    `select id, password_hash, totp_enabled from social.admins where email = $1 and disabled_at is null`,
    [addr],
  );
  // Same work and the same answer whether or not the account exists.
  const ok = await checkPassword(password, row?.password_hash ?? "scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAA");
  if (!row || !ok || row.password_hash === "!") {
    await recordAuthEvent(d, "admin_fail", null, ipHash);
    throw new HttpError(401, "wrong_password", "Email or password not recognised.");
  }
  if (!row.totp_enabled) throw new HttpError(403, "setup_needed", "Finish setting up from your invite link first.");
  await clear(d, "admin", `email:${addr}`);
  await startAdminSession(d, row.id, true);
}

export async function codeStep(d: Db, pendingSessionId: string, adminId: string, code: string) {
  const v = await reserve(d, "admin", `totp:${adminId}`);
  if (!v.ok) throw new HttpError(429, "locked", `Too many attempts. Try again in ${Math.ceil(v.retryAfterSec / 60)} minutes.`);
  const [row] = await d.query<{ totp_secret_enc: string; totp_last_step: string }>(
    `select totp_secret_enc, totp_last_step from social.admins where id = $1 and totp_enabled and disabled_at is null`,
    [adminId],
  );
  if (!row) throw new HttpError(401, "admin_signed_out", "Sign in again.");
  const step = verifyTotp(unseal(row.totp_secret_enc), code, Number(row.totp_last_step));
  if (step === null) {
    await recordAuthEvent(d, "admin_fail", null, null);
    throw new HttpError(401, "wrong_code", "That code didn’t match. Use the current code from your app.");
  }
  await d.tx(async (t) => {
    // Atomic replay guard: a second use of the same step finds no row to update.
    const ok = await t.query(
      `update social.admins set totp_last_step = $2 where id = $1 and totp_last_step < $2 returning id`,
      [adminId, step],
    );
    if (!ok.length) throw new HttpError(401, "wrong_code", "That code was already used. Wait for the next one.");
    await t.query(`update social.sessions set revoked_at = now() where id = $1`, [pendingSessionId]);
    await clear(t, "admin", `totp:${adminId}`);
    await audit(t, adminId, "admin_signed_in", "admin", adminId);
    await startAdminSession(t, adminId, false);
  });
}
