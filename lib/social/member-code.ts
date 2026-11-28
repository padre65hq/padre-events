import "server-only";

import type { Db } from "./db";
import { HttpError } from "./http";
import { mailConfigured, sendMail } from "./mail";
import {
  burnVerifierTime,
  checkMemberCodeVerifier,
  hashIp,
  hashToken,
  makeMemberCodeVerifier,
  MEMBER_CODE_PATTERN,
  newSessionToken,
  randomId,
} from "./secrets";
import { startGuestSession } from "./session";
import { clear, POLICIES, recordAuthEvent, reserve, underAttack } from "./throttle";

/**
 * Member sign-in for club.padre65.com/v2: email + a 4-6 digit code the member chose.
 *
 * - No name search: the only answers are "signed in" or "that email and code don't
 *   match", the same whether or not the email is on the list.
 * - Codes needn't be unique: each is checked against the guests with that email only.
 * - Attempts are limited per connection and per email (the same limits as the
 *   four-digit codes), and a wrong email costs the same time as a wrong code.
 * - A member sets (or resets) their code through a one-time link: an admin creates it
 *   in the photos admin, or it is emailed on "Forgot your code?" once mail is on.
 */

const LINK_DAYS = 7;
export const SITE = "https://club.padre65.com";

function locked(retryAfterSec: number): never {
  const mins = Math.max(1, Math.ceil(retryAfterSec / 60));
  throw new HttpError(429, "locked", `Too many attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`);
}

const tidyEmail = (e: string) => e.trim().toLowerCase();

export async function loginWithEmailCode(d: Db, rawEmail: string, code: string, ip: string): Promise<{ label: string }> {
  const email = tidyEmail(rawEmail);
  if (!email.includes("@") || !MEMBER_CODE_PATTERN.test(code)) {
    throw new HttpError(400, "invalid", "Enter your email and your 4 to 6 digit code.");
  }
  const ipHash = hashIp(ip);
  const ipVerdict = await reserve(d, "ip", ipHash);
  if (!ipVerdict.ok) locked(ipVerdict.retryAfterSec);
  const emailKey = `member:${hashToken(email)}`;
  const policy = (await underAttack(d)) ? { ...POLICIES.guest, limit: 3 } : POLICIES.guest;
  const emailVerdict = await reserve(d, "guest", emailKey, policy);
  if (!emailVerdict.ok) locked(emailVerdict.retryAfterSec);

  const rows = await d.query<{ guest_id: string; verifier: string; status: string; label: string; version: number | null }>(
    `select p.guest_id, p.member_code_verifier as verifier, g.status, g.display_label as label, v.version
       from social.guest_private p
       join social.guests g on g.id = p.guest_id
       left join social.code_verifiers v on v.guest_id = p.guest_id
      where lower(p.email) = $1 and p.member_code_verifier is not null
      limit 5`,
    [email],
  );
  let match: (typeof rows)[number] | null = null;
  for (const r of rows) {
    if (await checkMemberCodeVerifier(r.guest_id, code, r.verifier)) {
      match = r;
      break;
    }
  }
  if (!rows.length) await burnVerifierTime();
  if (!match) {
    await recordAuthEvent(d, "member_code_fail", null, ipHash);
    throw new HttpError(401, "wrong_code", "That email and code don’t match. Check them and try again.");
  }
  if (match.status !== "active") {
    throw new HttpError(403, "suspended", "This profile is not active. Contact info@padre65.com.");
  }
  await clear(d, "guest", emailKey);
  await recordAuthEvent(d, "member_code_ok", match.guest_id, ipHash);
  await d.query(
    `update social.guest_private set first_login_at = coalesce(first_login_at, now()), last_login_at = now() where guest_id = $1`,
    [match.guest_id],
  );
  await startGuestSession(d, match.guest_id, match.version ?? 0);
  return { label: match.label };
}

/** A one-time set-code link for a guest. Older unused links for them stop working. */
export async function createMemberCodeLink(d: Db, guestId: string, by: "admin" | "email"): Promise<string> {
  const { token, hash } = newSessionToken();
  await d.tx(async (t) => {
    await t.query(`update social.member_code_links set used_at = now() where guest_id = $1 and used_at is null`, [guestId]);
    await t.query(
      `insert into social.member_code_links (id, guest_id, token_hash, created_by, expires_at)
       values ($1, $2, $3, $4, now() + make_interval(days => $5::int))`,
      [randomId(), guestId, hash, by, LINK_DAYS],
    );
  });
  // The token goes after #, so it never reaches a server log or a referrer header.
  return `${SITE}/v2#set=${token}`;
}

async function linkFor(d: Db, token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw new HttpError(400, "bad_link", "This link isn’t valid. Ask us for a new one.");
  const [row] = await d.query<{ id: string; guest_id: string; label: string; email: string | null; status: string }>(
    `select l.id, l.guest_id, g.display_label as label, p.email, g.status
       from social.member_code_links l
       join social.guests g on g.id = l.guest_id
       join social.guest_private p on p.guest_id = l.guest_id
      where l.token_hash = $1 and l.used_at is null and l.expires_at > now()`,
    [hashToken(token)],
  );
  if (!row) throw new HttpError(410, "link_expired", "This link has expired or was already used. Ask us for a new one.");
  if (row.status !== "active") throw new HttpError(403, "suspended", "This profile is not active. Contact info@padre65.com.");
  return row;
}

/** What the set-code side shows: the member's name and the email they'll sign in with. */
export async function describeMemberCodeLink(d: Db, token: string) {
  const row = await linkFor(d, token);
  return { label: row.label, email: row.email };
}

export async function setMemberCode(d: Db, token: string, code: string, ip: string): Promise<{ label: string }> {
  if (!MEMBER_CODE_PATTERN.test(code)) throw new HttpError(400, "invalid", "Choose a code of 4 to 6 digits.");
  if (/^(\d)\1+$/.test(code) || "0123456789".includes(code) || "9876543210".includes(code)) {
    throw new HttpError(400, "too_simple", "That code is too easy to guess. Choose another.");
  }
  const verdict = await reserve(d, "ip", hashIp(ip));
  if (!verdict.ok) locked(verdict.retryAfterSec);
  const row = await linkFor(d, token);
  if (!row.email) throw new HttpError(409, "no_email", "We don’t have an email for you yet. Contact info@padre65.com.");
  const verifier = await makeMemberCodeVerifier(row.guest_id, code);
  await d.tx(async (t) => {
    await t.query(`update social.member_code_links set used_at = now() where id = $1`, [row.id]);
    await t.query(
      `update social.guest_private
          set member_code_verifier = $2, member_code_set_at = now(),
              email_ack_at = coalesce(email_ack_at, now()), email_ack_source = coalesce(email_ack_source, 'confirmed'),
              first_login_at = coalesce(first_login_at, now()), last_login_at = now()
        where guest_id = $1`,
      [row.guest_id, verifier],
    );
  });
  const [v] = await d.query<{ version: number }>(`select version from social.code_verifiers where guest_id = $1`, [row.guest_id]);
  await startGuestSession(d, row.guest_id, v?.version ?? 0);
  await recordAuthEvent(d, "member_code_set", row.guest_id, hashIp(ip));
  return { label: row.label };
}

/**
 * "Forgot your code?" Emails a set-code link to that address if it belongs to an active
 * member. The answer is the same either way, so it can't be used to test who is listed.
 */
export async function emailMemberCodeLink(d: Db, rawEmail: string, ip: string): Promise<void> {
  if (!mailConfigured()) throw new HttpError(503, "mail_off", "Email info@padre65.com and we’ll send a new one.");
  const email = tidyEmail(rawEmail);
  const verdict = await reserve(d, "request", hashIp(ip));
  if (!verdict.ok) locked(verdict.retryAfterSec);
  const [row] = await d.query<{ guest_id: string; first_name: string }>(
    `select p.guest_id, p.first_name from social.guest_private p join social.guests g on g.id = p.guest_id
      where lower(p.email) = $1 and g.status = 'active' order by p.last_login_at desc nulls last limit 1`,
    [email],
  );
  if (!row) return;
  const link = await createMemberCodeLink(d, row.guest_id, "email");
  // Wording to be confirmed by Daniel before mail is switched on.
  await sendMail(
    email,
    "Padre65 Club",
    `Hi ${row.first_name},\n\nUse this link to set your code for club.padre65.com:\n${link}\n\nIt works once and for ${LINK_DAYS} days.\n\nPadre65`,
  ).catch((err) => console.error(`[club] set-code email not sent: ${(err as Error).message}`));
}
