import "server-only";

import { cookies } from "next/headers";

import { db, type Db } from "./db";
import { HttpError } from "./http";
import { hashToken, newSessionToken, randomId } from "./secrets";

/**
 * Server-managed sessions. The cookie holds a random token; the database holds
 * its hash, its expiry and whether it has been revoked. Signing out, an admin
 * revoke, a code reset and a suspension all end a session immediately.
 *
 * Cookies are scoped to /social, so nothing else on events.padre65.com ever
 * receives them.
 */

export const GUEST_COOKIE = "p65_social";
export const ADMIN_COOKIE = "p65_social_admin";
const COOKIE_PATH = "/social";

export const GUEST_DAYS = 30;
const ADMIN_HOURS = 12;
const ADMIN_PENDING_MIN = 5;

const secure = () => process.env.NODE_ENV === "production";

export type GuestSession = {
  sessionId: string;
  guestId: string;
  label: string;
  isTest: boolean;
  needsEmailAck: boolean;
};

export type AdminSession = { sessionId: string; adminId: string; name: string; email: string };

async function setCookie(name: string, value: string, maxAgeSec: number) {
  (await cookies()).set(name, value, {
    httpOnly: true,
    secure: secure(),
    sameSite: "lax",
    path: COOKIE_PATH,
    maxAge: maxAgeSec,
  });
}

async function clearCookie(name: string) {
  (await cookies()).set(name, "", { httpOnly: true, secure: secure(), sameSite: "lax", path: COOKIE_PATH, maxAge: 0 });
}

// ---------------------------------------------------------------------------
// Guests
// ---------------------------------------------------------------------------

export async function startGuestSession(d: Db, guestId: string, codeVersion: number) {
  const { token, hash } = newSessionToken();
  await d.query(
    `insert into social.sessions (id, token_hash, kind, guest_id, code_version, expires_at)
     values ($1, $2, 'guest', $3, $4, now() + make_interval(days => $5::int))`,
    [randomId(), hash, guestId, codeVersion, GUEST_DAYS],
  );
  await setCookie(GUEST_COOKIE, token, GUEST_DAYS * 86400);
}

export async function currentGuest(): Promise<GuestSession | null> {
  const token = (await cookies()).get(GUEST_COOKIE)?.value;
  if (!token || token.length > 100) return null;
  const d = await db();
  const [row] = await d.query<{
    id: string;
    guest_id: string;
    display_label: string;
    is_test: boolean;
    email_ack_at: Date | null;
    last_seen_at: Date;
  }>(
    `select s.id, s.guest_id, g.display_label, g.is_test, p.email_ack_at, s.last_seen_at
       from social.sessions s
       join social.guests g on g.id = s.guest_id
       join social.guest_private p on p.guest_id = g.id
       join social.code_verifiers v on v.guest_id = g.id
      where s.token_hash = $1 and s.kind = 'guest'
        and s.revoked_at is null and s.expires_at > now()
        and g.status = 'active' and v.version = s.code_version`,
    [hashToken(token)],
  );
  if (!row) return null;
  if (Date.now() - new Date(row.last_seen_at).getTime() > 10 * 60_000) {
    await d.query(`update social.sessions set last_seen_at = now() where id = $1`, [row.id]);
  }
  return {
    sessionId: row.id,
    guestId: row.guest_id,
    label: row.display_label,
    isTest: row.is_test,
    needsEmailAck: !row.email_ack_at,
  };
}

export async function requireGuest(): Promise<GuestSession> {
  const g = await currentGuest();
  if (!g) throw new HttpError(401, "signed_out", "Sign in to continue.");
  return g;
}

export async function endGuestSession() {
  const token = (await cookies()).get(GUEST_COOKIE)?.value;
  if (token) {
    await (await db()).query(`update social.sessions set revoked_at = now() where token_hash = $1`, [hashToken(token)]);
  }
  await clearCookie(GUEST_COOKIE);
}

// ---------------------------------------------------------------------------
// Admins — password, then a TOTP code. The first step yields a five-minute
// "pending" session that can do nothing but complete the second.
// ---------------------------------------------------------------------------

export async function startAdminSession(d: Db, adminId: string, pending: boolean) {
  const { token, hash } = newSessionToken();
  await d.query(
    `insert into social.sessions (id, token_hash, kind, admin_id, expires_at)
     values ($1, $2, $3, $4, now() + make_interval(mins => $5::int))`,
    [randomId(), hash, pending ? "admin_pending" : "admin", adminId, pending ? ADMIN_PENDING_MIN : ADMIN_HOURS * 60],
  );
  await setCookie(ADMIN_COOKIE, token, pending ? ADMIN_PENDING_MIN * 60 : ADMIN_HOURS * 3600);
}

async function adminRow(kind: "admin" | "admin_pending") {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!token || token.length > 100) return null;
  const [row] = await (await db()).query<{ id: string; admin_id: string; display_name: string; email: string }>(
    `select s.id, s.admin_id, a.display_name, a.email
       from social.sessions s join social.admins a on a.id = s.admin_id
      where s.token_hash = $1 and s.kind = $2 and s.revoked_at is null
        and s.expires_at > now() and a.disabled_at is null`,
    [hashToken(token), kind],
  );
  return row ?? null;
}

export async function currentAdmin(): Promise<AdminSession | null> {
  const row = await adminRow("admin");
  return row ? { sessionId: row.id, adminId: row.admin_id, name: row.display_name, email: row.email } : null;
}

export async function pendingAdmin(): Promise<{ sessionId: string; adminId: string } | null> {
  const row = await adminRow("admin_pending");
  return row ? { sessionId: row.id, adminId: row.admin_id } : null;
}

export async function requireAdmin(): Promise<AdminSession> {
  const a = await currentAdmin();
  if (!a) throw new HttpError(401, "admin_signed_out", "Admin sign-in required.");
  return a;
}

export async function endAdminSession() {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (token) {
    await (await db()).query(`update social.sessions set revoked_at = now() where token_hash = $1`, [hashToken(token)]);
  }
  await clearCookie(ADMIN_COOKIE);
}

export async function audit(
  d: Db,
  adminId: string | null,
  action: string,
  targetKind: string | null,
  targetId: string | null,
  detail: Record<string, unknown> = {},
) {
  await d.query(
    `insert into social.audit_log (admin_id, action, target_kind, target_id, detail) values ($1, $2, $3, $4, $5)`,
    [adminId, action, targetKind, targetId, JSON.stringify(detail)],
  );
}
