import "server-only";

import { randomInt } from "node:crypto";

import { cookies } from "next/headers";

import { HttpError } from "@/lib/social/http";
import { hashToken, keyedHash, newSessionToken, randomId } from "@/lib/social/secrets";

import { sdb, t, type Db, type Space } from "./db";
import { TEAM_ID } from "./demo";
import { shopifyConfigured } from "./shopify";

/**
 * Device access. There are no personal codes: each phone or tablet is set up
 * once by opening the private setup link (/staff/unlock#<STAFF_DEVICE_KEY>),
 * which leaves a year-long session cookie (scoped to /staff, HttpOnly) for one
 * shared "Pop-up team" identity. Without it the app shows nothing, so
 * customer details are never open to anyone who finds the address.
 *
 * The cookie also records which data it belongs to (live or demo), so the
 * two never mix.
 */

export const COOKIE = "p65_staff";
const COOKIE_PATH = "/staff";
const DAYS = 365;

export type Role = "staff" | "manager";
export type Staff = {
  space: Space;
  staffId: string;
  name: string;
  role: Role;
  preferredView: "foh" | "boh";
};

export function newStaffCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function codeLookup(code: string): string {
  return keyedHash("staff-code", code);
}

async function setCookie(value: string, maxAge: number) {
  (await cookies()).set(COOKIE, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: COOKIE_PATH,
    maxAge,
  });
}

export async function startSession(d: Db, space: Space, staffId: string) {
  const { token, hash } = newSessionToken();
  await d.query(
    `insert into ${t(space, "sessions")} (id, token_hash, staff_id, expires_at)
     values ($1, $2, $3, now() + make_interval(days => $4::int))`,
    [randomId(), hash, staffId, DAYS],
  );
  await setCookie(`${space === "demo" ? "d" : "l"}.${token}`, DAYS * 86400);
}

function parseCookie(v: string | undefined): { space: Space; token: string } | null {
  if (!v || v.length > 100) return null;
  const [p, token] = [v.slice(0, 2), v.slice(2)];
  if (p === "l.") return { space: "live", token };
  if (p === "d.") return { space: "demo", token };
  return null;
}

export async function currentStaff(): Promise<Staff | null> {
  const c = parseCookie((await cookies()).get(COOKIE)?.value);
  const d = await sdb();
  // The cookie only proves this device was set up. Which data it sees (live
  // or sample) always follows the server's setting, so a phone set up before
  // Shopify was connected moves to live data with everyone else.
  let allowed = false;
  if (c) {
    const rows = await d.query(
      `select 1 from ${t(c.space, "sessions")} s join ${t(c.space, "staff_members")} m on m.id = s.staff_id
        where s.token_hash = $1 and s.revoked_at is null and s.expires_at > now() and m.active`,
      [hashToken(c.token)],
    );
    allowed = rows.length > 0;
  }
  // On this computer (development only) the app opens without setting the device up.
  if (!allowed && process.env.NODE_ENV !== "production" && !process.env.VERCEL) allowed = true;
  if (!allowed) return null;
  const space = defaultSpace();
  await ensureTeam(d, space);
  return { space, staffId: TEAM_ID, name: "Pop-up team", role: "manager", preferredView: "foh" };
}

/**
 * Live once Shopify is connected, sample data until then. STAFF_SPACE
 * ("live" or "demo") overrides.
 */
export function defaultSpace(): Space {
  const forced = process.env.STAFF_SPACE;
  if (forced === "live" || forced === "demo") return forced;
  return shopifyConfigured() ? "live" : "demo";
}

/** Every device signs in as one shared identity: there are no personal codes. */
export async function ensureTeam(d: Db, space: Space) {
  await d.query(
    `insert into ${t(space, "staff_members")} (id, name, role, code_lookup) values ($1, 'Pop-up team', 'manager', $2)
     on conflict (id) do nothing`,
    [TEAM_ID, `team-${TEAM_ID}`],
  );
}

/**
 * Stock, Customer Details and Requests are open to anyone with the normal
 * link (Daniel's decision, 20 Nov 2026): no device setup needed. Setup and the
 * customer download still use requireStaff(), so they need a set-up device.
 */
export async function openAccess(): Promise<Staff> {
  const s = await currentStaff();
  if (s) return s;
  const space = defaultSpace();
  await ensureTeam(await sdb(), space);
  return { space, staffId: TEAM_ID, name: "Pop-up team", role: "staff", preferredView: "foh" };
}

/**
 * Per-connection cap for the open forms, so a bot can't push hundreds of
 * fake customers into Shopify. Staff never get near it.
 */
export async function allowSend(d: Db, ipKey: string, scope: string, limit: number, windowMin: number) {
  const [row] = await d.query<{ attempts: number }>(
    `insert into ${t("live", "login_throttle")} as x (key, attempts, window_start) values ($1, 1, now())
     on conflict (key) do update set
       attempts = case when x.window_start < now() - make_interval(mins => $2::int) then 1 else x.attempts + 1 end,
       window_start = case when x.window_start < now() - make_interval(mins => $2::int) then now() else x.window_start end
     returning attempts`,
    [`${scope}:${ipKey}`, windowMin],
  );
  if (row.attempts > limit) {
    throw new HttpError(429, "too_many", "Too many sent from this connection. Wait a few minutes and try again.");
  }
}

/** Every route calls this. Role checks happen here, on the server. */
export async function requireStaff(role?: Role): Promise<Staff> {
  const s = await currentStaff();
  if (!s) throw new HttpError(401, "signed_out", "Sign in to continue.");
  if (role === "manager" && s.role !== "manager") {
    throw new HttpError(403, "forbidden", "Managers only.");
  }
  return s;
}

export async function endSession() {
  const c = parseCookie((await cookies()).get(COOKIE)?.value);
  if (c) {
    await (await sdb()).query(`update ${t(c.space, "sessions")} set revoked_at = now() where token_hash = $1`, [
      hashToken(c.token),
    ]);
  }
  await setCookie("", 0);
}

export function demoAllowed(): boolean {
  return process.env.STAFF_DEMO !== "off";
}

/**
 * Throttle: 8 wrong codes per IP per 15 minutes, 60 across everyone. One
 * atomic upsert reserves the attempt before the code is checked.
 */
export async function reserveAttempt(d: Db, ipKey: string): Promise<boolean> {
  for (const [key, limit] of [
    [`ip:${ipKey}`, 8],
    ["global", 60],
  ] as const) {
    const [row] = await d.query<{ attempts: number }>(
      `insert into ${t("live", "login_throttle")} as x (key, attempts, window_start) values ($1, 1, now())
       on conflict (key) do update set
         attempts = case when x.window_start < now() - interval '15 minutes' then 1 else x.attempts + 1 end,
         window_start = case when x.window_start < now() - interval '15 minutes' then now() else x.window_start end
       returning attempts`,
      [key],
    );
    if (row.attempts > limit) return false;
  }
  return true;
}

export async function clearAttempts(d: Db, ipKey: string) {
  await d.query(`delete from ${t("live", "login_throttle")} where key = $1`, [`ip:${ipKey}`]);
  await d.query(
    `update ${t("live", "login_throttle")} set attempts = greatest(attempts - 1, 0) where key = 'global'`,
  );
}
