import "server-only";

import type { Db } from "./db";
import { computeLabels, nameKey } from "./names";

/**
 * Recomputes every display label. Labels depend on the whole guest list (a
 * new "Alex" changes the existing one to "Alex B"), so any import or name edit
 * runs this inside the same transaction. A few hundred rows: cheap.
 */
export async function relabelAll(d: Db) {
  const rows = await d.query<{
    id: string;
    first_name: string;
    last_name: string;
    display_label_override: string | null;
    created_at: Date;
    display_label: string;
    label_conflict: boolean;
  }>(
    `select g.id, p.first_name, p.last_name, p.display_label_override, g.created_at, g.display_label, g.label_conflict
       from social.guests g join social.guest_private p on p.guest_id = g.id`,
  );
  const labels = computeLabels(
    rows.map((r) => ({
      id: r.id,
      firstName: r.first_name,
      lastName: r.last_name,
      override: r.display_label_override,
      createdAt: r.created_at,
    })),
  );
  const before = new Map(rows.map((r) => [r.id, r]));
  for (const l of labels) {
    const r = before.get(l.id)!;
    if (r.display_label === l.label && r.label_conflict === l.conflict) continue;
    await d.query(`update social.guests set display_label = $2, label_conflict = $3, updated_at = now() where id = $1`, [
      l.id,
      l.label,
      l.conflict,
    ]);
  }
}

/**
 * The public name finder. Requires two characters, returns at most six
 * labels. The first word matches the start of a first name; a second word, if
 * typed, matches the start of the surname — but only the label is returned,
 * never the surname itself, an email or anything else.
 */
export async function findForLogin(d: Db, query: string): Promise<{ id: string; label: string }[]> {
  const words = nameKey(query).split(" ").filter(Boolean);
  if (!words.length || words.join("").length < 2) return [];
  const [first, ...rest] = words;
  const last = rest.join("");
  return d.query(
    `select g.id, g.display_label as label
       from social.guests g join social.guest_private p on p.guest_id = g.id
       join social.code_verifiers v on v.guest_id = g.id -- no code yet: nothing to sign in with
      where g.status = 'active'
        and g.first_key like $1 || '%'
        and ($2 = '' or p.last_key like $2 || '%')
      order by g.first_key, g.display_label
      limit 6`,
    [escapeLike(first), escapeLike(last)],
  );
}

/** Signed-in guests: the same matcher for @mentions and filters. */
export async function findPeople(d: Db, query: string, limit = 8): Promise<{ id: string; label: string }[]> {
  const q = nameKey(query);
  if (!q) return [];
  return d.query(
    `select id, display_label as label from social.guests
      where status = 'active' and is_test = false
        and (first_key like $1 || '%' or lower(display_label) like $1 || '%')
      order by display_label limit $2`,
    [escapeLike(q.split(" ")[0]), limit],
  );
}

function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function lastKey(lastName: string) {
  return nameKey(lastName).replace(/[\s'-]+/g, "");
}
