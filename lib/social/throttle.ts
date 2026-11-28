import "server-only";

import type { Db } from "./db";

/**
 * Persistent, atomic throttling.
 *
 * Each attempt is *reserved* before the code is checked: one upsert increments
 * the counter and returns it, so two serverless instances racing on the same
 * guest cannot both slip under the limit. A correct code clears the guest's
 * counter afterwards.
 *
 * Locks escalate (15 → 30 → 60 → 120 minutes, never longer) and decay: a
 * level drops back once a full window passes without trouble. Nothing is
 * permanent, and an admin reset clears it immediately.
 */

export type Policy = { limit: number; windowMin: number; baseLockMin: number; maxLockMin: number };

export const POLICIES = {
  // Four digits: five tries per guest per 15 minutes.
  guest: { limit: 5, windowMin: 15, baseLockMin: 15, maxLockMin: 120 },
  // Generous, because a whole party may share the venue's Wi-Fi.
  ip: { limit: 40, windowMin: 15, baseLockMin: 15, maxLockMin: 60 },
  // Name finder: enough to type a name several times over.
  lookup: { limit: 120, windowMin: 5, baseLockMin: 5, maxLockMin: 30 },
  admin: { limit: 5, windowMin: 15, baseLockMin: 15, maxLockMin: 120 },
  request: { limit: 5, windowMin: 60, baseLockMin: 60, maxLockMin: 240 },
  people: { limit: 300, windowMin: 5, baseLockMin: 5, maxLockMin: 15 },
} satisfies Record<string, Policy>;

export type Scope = keyof typeof POLICIES;

export type Verdict = { ok: true } | { ok: false; retryAfterSec: number };

export async function reserve(db: Db, scope: Scope, key: string, policy: Policy = POLICIES[scope]): Promise<Verdict> {
  const [row] = await db.query<{ attempts: number; locked_until: Date | null; lock_level: number }>(
    `insert into social.auth_throttle as t (scope, key, attempts, window_start)
       values ($1, $2, 1, now())
     on conflict (scope, key) do update set
       attempts = case
         when t.locked_until is not null and t.locked_until > now() then t.attempts
         when t.window_start < now() - make_interval(mins => $3::int) then 1
         else t.attempts + 1 end,
       window_start = case
         when t.locked_until is not null and t.locked_until > now() then t.window_start
         when t.window_start < now() - make_interval(mins => $3::int) then now()
         else t.window_start end,
       lock_level = case
         when t.locked_until is null and t.window_start < now() - make_interval(mins => $3::int * 4)
           then 0 else t.lock_level end,
       updated_at = now()
     returning attempts, locked_until, lock_level`,
    [scope, key, policy.windowMin],
  );

  const now = Date.now();
  if (row.locked_until && new Date(row.locked_until).getTime() > now) {
    return { ok: false, retryAfterSec: Math.ceil((new Date(row.locked_until).getTime() - now) / 1000) };
  }
  if (row.attempts <= policy.limit) return { ok: true };

  const lockMin = Math.min(policy.maxLockMin, policy.baseLockMin * 2 ** row.lock_level);
  await db.query(
    `update social.auth_throttle
        set locked_until = now() + make_interval(mins => $3::int), lock_level = lock_level + 1,
            attempts = 0, window_start = now()
      where scope = $1 and key = $2`,
    [scope, key, lockMin],
  );
  return { ok: false, retryAfterSec: lockMin * 60 };
}

export async function clear(db: Db, scope: Scope, key: string) {
  await db.query(
    `update social.auth_throttle set attempts = 0, locked_until = null, lock_level = 0, updated_at = now()
      where scope = $1 and key = $2`,
    [scope, key],
  );
}

/**
 * Global abuse signal: if failed codes across every guest pass a threshold,
 * the per-guest limit tightens to three until things calm down. Admins see
 * the count on the analytics page.
 */
export async function underAttack(db: Db): Promise<boolean> {
  const [row] = await db.query<{ n: number }>(
    `select count(*)::int as n from social.auth_events where kind = 'code_fail' and at > now() - interval '10 minutes'`,
  );
  return row.n > 150;
}

export async function recordAuthEvent(db: Db, kind: string, guestId: string | null, ipHash: string | null) {
  await db.query(`insert into social.auth_events (kind, guest_id, ip_hash) values ($1, $2, $3)`, [
    kind,
    guestId,
    ipHash,
  ]);
}
