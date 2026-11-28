import "server-only";

import type { Db } from "./db";
import { lastKey, relabelAll } from "./guests";
import { HttpError } from "./http";
import { analyse, type Analysed, analysePeople, type Existing, kiezPeople, type Mapping, parseCsv } from "./import";
import { readGuestSheet } from "./kiez-source";
import { nameKey, tidyName } from "./names";
import { makeCodeVerifier, newGuestCode, randomId, seal, unseal } from "./secrets";
import { audit } from "./session";

export const MAX_CSV_BYTES = 1_000_000;

export type GuestRow = {
  id: string;
  label: string;
  first_name: string;
  last_name: string;
  email: string | null;
  email_ack_at: string | null;
  email_ack_source: string | null;
  contact_note: string | null;
  display_label_override: string | null;
  status: string;
  label_conflict: boolean;
  is_test: boolean;
  has_code: boolean;
  /** The current code, for admins. Null when there is none, or it was issued before codes were kept. */
  code: string | null;
  code_issued_at: string | null;
  /** When an admin marked the current code as sent to the guest. */
  code_shared_at: string | null;
  last_login_at: string | null;
  sessions: number;
  tagged: number;
  // Activity, all time.
  logins: number;
  likes: number;
  comments: number;
  views: number;
  downloads: number;
  shares: number;
  uploads: number;
};

export async function listGuests(d: Db): Promise<GuestRow[]> {
  const rows = await d.query<GuestRow & { code_sealed: string | null }>(
    `select g.id, g.display_label as label, p.first_name, p.last_name, p.email, p.email_ack_at, p.email_ack_source,
            p.contact_note, p.display_label_override, g.status, g.label_conflict, g.is_test,
            (v.guest_id is not null) as has_code, v.code_sealed, v.issued_at as code_issued_at, v.shared_at as code_shared_at,
            p.last_login_at,
            (select count(*)::int from social.sessions s where s.guest_id = g.id and s.revoked_at is null
               and s.expires_at > now() and s.code_version = v.version) as sessions,
            (select count(*)::int from social.people_tags t where t.guest_id = g.id) as tagged,
            coalesce(a.logins, 0) as logins, coalesce(l.n, 0) as likes, coalesce(c.n, 0) as comments,
            coalesce(qv.n, 0) as views, coalesce(dl.n, 0) as downloads, coalesce(sh.n, 0) as shares,
            coalesce(up.n, 0) as uploads
       from social.guests g
       join social.guest_private p on p.guest_id = g.id
       left join social.code_verifiers v on v.guest_id = g.id
       left join (select guest_id, count(*)::int as logins from social.auth_events where kind = 'code_ok' group by guest_id) a on a.guest_id = g.id
       left join (select guest_id, count(*)::int as n from social.likes group by guest_id) l on l.guest_id = g.id
       left join (select author_guest_id as guest_id, count(*)::int as n from social.comments where deleted_at is null group by author_guest_id) c on c.guest_id = g.id
       left join (select guest_id, count(*)::int as n from social.qualified_views group by guest_id) qv on qv.guest_id = g.id
       left join (select guest_id, count(*)::int as n from social.download_events where guest_id is not null group by guest_id) dl on dl.guest_id = g.id
       left join (select guest_id, count(*)::int as n from social.share_intents group by guest_id) sh on sh.guest_id = g.id
       left join (select uploader_guest_id as guest_id, count(*)::int as n from social.photos
                   where uploader_guest_id is not null and status not in ('uploading', 'deleted') group by uploader_guest_id) up on up.guest_id = g.id
      order by lower(p.first_name), lower(p.last_name), g.created_at`,
  );
  return rows.map(({ code_sealed, ...g }) => ({ ...g, code: openCode(code_sealed) }));
}

const CODE_KEY = "guest-code";

function openCode(sealed: string | null): string | null {
  if (!sealed) return null;
  try {
    return unseal(sealed, CODE_KEY);
  } catch {
    return null;
  }
}

async function existingForImport(d: Db): Promise<Existing[]> {
  const rows = await d.query<{ id: string; first_name: string; last_name: string; email: string | null; email_ack_at: Date | null; source_key: string | null }>(
    `select g.id, p.first_name, p.last_name, p.email, p.email_ack_at, p.source_key
       from social.guests g join social.guest_private p on p.guest_id = g.id`,
  );
  return rows.map((r) => ({
    id: r.id,
    firstName: r.first_name,
    lastName: r.last_name,
    email: r.email,
    emailAcknowledged: Boolean(r.email_ack_at),
    sourceKey: r.source_key,
  }));
}

function rowsOf(text: string) {
  if (text.length > MAX_CSV_BYTES) throw new HttpError(413, "too_large", "That file is larger than 1 MB.");
  const all = parseCsv(text);
  if (all.length < 2) throw new HttpError(400, "empty", "The file needs a header row and at least one guest.");
  if (all.length > 5001) throw new HttpError(400, "too_many", "Import up to 5,000 guests at a time.");
  return { header: all[0], rows: all.slice(1) };
}

export async function previewImport(d: Db, text: string, mapping: Mapping | null) {
  const { header, rows } = rowsOf(text);
  const { guessMapping } = await import("./import");
  const map = mapping ?? guessMapping(header);
  const analysed = analyse(rows, map, await existingForImport(d));
  return { header, mapping: map, rows: analysed };
}

/**
 * Applies an import exactly as previewed. The file is re-analysed here, and
 * every decision must be one the preview offered for that row. Blank cells
 * never erase existing data, a confirmed email is never overwritten, and no
 * code is created or changed — codes are issued separately.
 */
export async function commitImport(
  d: Db,
  adminId: string,
  filename: string,
  text: string,
  mapping: Mapping,
  decisions: Record<string, string>,
) {
  const { rows } = rowsOf(text);
  return applyImport(d, adminId, filename, analyse(rows, mapping, await existingForImport(d)), decisions);
}

/**
 * Sync from the Kiez RSVPs sheet: the RSVPs and their plus-ones. Safe to run
 * again whenever the sheet changes — people are matched by their source row,
 * so a refresh adds new names and corrects changed ones without duplicates.
 * Nobody is removed when they disappear from the sheet.
 */
export async function previewKiez(d: Db) {
  const { rows, tab } = await readGuestSheet();
  const analysed = analysePeople(kiezPeople(rows), await existingForImport(d));
  return { tab, rows: analysed };
}

export async function commitKiez(d: Db, adminId: string, decisions: Record<string, string>) {
  const { rows, tab } = await readGuestSheet();
  return applyImport(d, adminId, `Google Sheet: ${tab}`, analysePeople(kiezPeople(rows), await existingForImport(d)), decisions);
}

/**
 * Writes an analysed import. Decisions are keyed by each row's `key` (its
 * source key, or its row number for a CSV) and must be one the preview
 * offered. A row with a source key records it, so the next sync finds the
 * same person; an existing contact note is kept for synced rows.
 */
async function applyImport(d: Db, adminId: string, label: string, analysed: Analysed[], decisions: Record<string, string>) {
  const filename = label;
  const counts = { created: 0, updated: 0, skipped: 0, unchanged: 0, emailKept: 0 };

  return d.tx(async (t) => {
    const batchId = randomId();
    await t.query(`insert into social.import_batches (id, filename, created_by) values ($1, $2, $3)`, [
      batchId,
      filename.slice(0, 200),
      adminId,
    ]);
    const touched = new Set<string>();

    for (const r of analysed) {
      const action = decisions[r.key] ?? r.defaultAction;
      if (!r.allowed.includes(action)) throw new HttpError(400, "bad_decision", `Row ${r.row}: that choice isn’t available.`);
      if (action === "skip") {
        if (r.kind === "unchanged") counts.unchanged++;
        else counts.skipped++;
        continue;
      }
      if (action === "create") {
        const id = randomId();
        await t.query(`insert into social.guests (id, display_label, first_key) values ($1, $2, $3)`, [id, r.firstName, nameKey(r.firstName)]);
        await t.query(
          `insert into social.guest_private (guest_id, first_name, last_name, last_key, email, contact_note,
             display_label_override, source_import_id, source_row, source_key)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [id, r.firstName, r.lastName, lastKey(r.lastName), r.email, r.contactNote, r.labelOverride, batchId, r.row, r.sourceKey ?? null],
        );
        counts.created++;
        continue;
      }
      const targetId = action.slice("update:".length);
      if (touched.has(targetId)) throw new HttpError(400, "double_update", `Row ${r.row} updates a guest another row already updates.`);
      touched.add(targetId);
      const [cur] = await t.query<{ email: string | null; email_ack_at: Date | null }>(
        `select email, email_ack_at from social.guest_private where guest_id = $1 for update`,
        [targetId],
      );
      if (!cur) throw new HttpError(409, "gone", `Row ${r.row}: that guest no longer exists.`);
      const keepEmail = Boolean(cur.email_ack_at) || !r.email;
      if (cur.email_ack_at && r.email && r.email !== cur.email?.toLowerCase()) counts.emailKept++;
      await t.query(
        `update social.guest_private set
           first_name = $2, last_name = case when $3 = '' then last_name else $3 end,
           last_key = case when $3 = '' then last_key else $4 end,
           email = case when $5 then email else $6 end,
           contact_note = case when $11::text is not null then coalesce(contact_note, $7) else coalesce($7, contact_note) end,
           display_label_override = coalesce($8, display_label_override),
           source_import_id = $9, source_row = $10,
           source_key = coalesce(source_key, $11)
         where guest_id = $1`,
        [targetId, r.firstName, r.lastName, lastKey(r.lastName), keepEmail, r.email, r.contactNote, r.labelOverride, batchId, r.row, r.sourceKey ?? null],
      );
      await t.query(`update social.guests set first_key = $2, updated_at = now() where id = $1`, [targetId, nameKey(r.firstName)]);
      counts.updated++;
    }

    await relabelAll(t);
    await t.query(`update social.import_batches set committed_at = now(), summary = $2 where id = $1`, [batchId, JSON.stringify(counts)]);
    await audit(t, adminId, "guests_imported", "import", batchId, { filename, ...counts });
    return counts;
  });
}

/**
 * Issues codes. "missing" gives a code to each chosen guest who has none;
 * "reset" replaces the code of each chosen guest, which ends their sessions.
 * The plaintext codes are returned once, for the admin to download, and are
 * not stored or logged anywhere.
 */
export async function issueCodes(d: Db, adminId: string, guestIds: string[], mode: "missing" | "reset") {
  if (!guestIds.length) throw new HttpError(400, "none", "Choose at least one guest.");
  if (guestIds.length > 2000) throw new HttpError(400, "too_many", "Choose up to 2,000 guests at a time.");
  const targets = await d.query<{ id: string; label: string; first_name: string; last_name: string; has_code: boolean }>(
    `select g.id, g.display_label as label, p.first_name, p.last_name, (v.guest_id is not null) as has_code
       from social.guests g join social.guest_private p on p.guest_id = g.id
       left join social.code_verifiers v on v.guest_id = g.id
      where g.id = any($1::uuid[])`,
    [guestIds],
  );
  const chosen = targets.filter((g) => (mode === "missing" ? !g.has_code : true));

  // Hashing is deliberately slow; do it before the transaction holds locks.
  const issued = await Promise.all(
    chosen.map(async (g) => {
      const code = newGuestCode();
      return { ...g, code, verifier: await makeCodeVerifier(g.id, code) };
    }),
  );

  await d.tx(async (t) => {
    for (const g of issued) {
      await t.query(
        `insert into social.code_verifiers (guest_id, verifier, code_sealed, version, issued_at, issued_by) values ($1, $2, $3, 1, now(), $4)
         on conflict (guest_id) do update set verifier = excluded.verifier, code_sealed = excluded.code_sealed,
           shared_at = null, shared_by = null,
           version = social.code_verifiers.version + 1, issued_at = now(), issued_by = excluded.issued_by`,
        [g.id, g.verifier, seal(g.code, CODE_KEY), adminId],
      );
      if (mode === "reset") {
        await t.query(`update social.sessions set revoked_at = now() where guest_id = $1 and revoked_at is null`, [g.id]);
        await t.query(`delete from social.auth_throttle where scope = 'guest' and key = $1`, [g.id]);
      }
    }
    // The audit records who and how many — never the codes.
    await audit(t, adminId, mode === "reset" ? "codes_reset" : "codes_issued", "guest", null, {
      count: issued.length,
      guestIds: issued.map((g) => g.id),
    });
  });

  return issued.map((g) => ({ id: g.id, label: g.label, firstName: g.first_name, lastName: g.last_name, code: g.code }));
}

/** Marks (or unmarks) the guest's current code as sent to them. */
export async function setCodeShared(d: Db, adminId: string, guestId: string, shared: boolean) {
  const rows = await d.query(
    `update social.code_verifiers set shared_at = case when $2 then now() end, shared_by = case when $2 then $3::uuid end
      where guest_id = $1 returning guest_id`,
    [guestId, shared, adminId],
  );
  if (!rows.length) throw new HttpError(409, "no_code", "This guest doesn’t have a code yet.");
  await audit(d, adminId, shared ? "code_marked_shared" : "code_marked_not_shared", "guest", guestId);
}

export async function setGuestStatus(d: Db, adminId: string, guestId: string, status: "active" | "suspended") {
  await d.tx(async (t) => {
    const rows = await t.query(`update social.guests set status = $2, updated_at = now() where id = $1 returning id`, [guestId, status]);
    if (!rows.length) throw new HttpError(404, "not_found", "Guest not found.");
    if (status === "suspended") {
      await t.query(`update social.sessions set revoked_at = now() where guest_id = $1 and revoked_at is null`, [guestId]);
    }
    await audit(t, adminId, status === "suspended" ? "guest_suspended" : "guest_reactivated", "guest", guestId);
  });
}

export async function revokeGuestSessions(d: Db, adminId: string, guestId: string) {
  await d.tx(async (t) => {
    await t.query(`update social.sessions set revoked_at = now() where guest_id = $1 and revoked_at is null`, [guestId]);
    await audit(t, adminId, "guest_sessions_revoked", "guest", guestId);
  });
}

export async function clearGuestLock(d: Db, adminId: string, guestId: string) {
  await d.query(`delete from social.auth_throttle where scope = 'guest' and key = $1`, [guestId]);
  await audit(d, adminId, "guest_lock_cleared", "guest", guestId);
}

const SAFE_LABEL = /^[\p{L}\p{N} .,'()&\-]{1,40}$/u;

export async function editGuest(
  d: Db,
  adminId: string,
  guestId: string,
  patch: { firstName?: string; lastName?: string; email?: string | null; contactNote?: string | null; labelOverride?: string | null },
) {
  const label = patch.labelOverride === undefined ? undefined : patch.labelOverride ? tidyName(patch.labelOverride) : null;
  if (label && (!SAFE_LABEL.test(label) || label.includes("@"))) {
    throw new HttpError(400, "bad_label", "Labels can use letters, numbers, spaces and . , ' ( ) & - only — never an email.");
  }
  await d.tx(async (t) => {
    const [cur] = await t.query<{ first_name: string; last_name: string; email: string | null }>(
      `select first_name, last_name, email from social.guest_private where guest_id = $1 for update`,
      [guestId],
    );
    if (!cur) throw new HttpError(404, "not_found", "Guest not found.");
    const first = patch.firstName !== undefined ? tidyName(patch.firstName) : cur.first_name;
    const last = patch.lastName !== undefined ? tidyName(patch.lastName) : cur.last_name;
    if (!first) throw new HttpError(400, "no_first", "A first name is required.");
    const emailChanged = patch.email !== undefined && (patch.email ?? null) !== cur.email;
    await t.query(
      `update social.guest_private set first_name = $2, last_name = $3, last_key = $4,
         email = case when $5 then $6 else email end,
         email_ack_at = case when $5 then null else email_ack_at end,
         email_ack_source = case when $5 then null else email_ack_source end,
         contact_note = case when $7 then $8 else contact_note end,
         display_label_override = case when $9 then $10 else display_label_override end
       where guest_id = $1`,
      [
        guestId,
        first,
        last,
        lastKey(last),
        emailChanged,
        patch.email ?? null,
        patch.contactNote !== undefined,
        patch.contactNote ?? null,
        label !== undefined,
        label ?? null,
      ],
    );
    await t.query(`update social.guests set first_key = $2, updated_at = now() where id = $1`, [guestId, nameKey(first)]);
    await relabelAll(t);
    // Field names only: the audit log is not a second copy of guests' details.
    await audit(t, adminId, "guest_edited", "guest", guestId, {
      fields: Object.keys(patch).filter((k) => patch[k as keyof typeof patch] !== undefined),
    });
  });
}

/** Template-shaped export, so the next import keeps everyone's guest_id. */
export async function exportGuestsCsvRows(d: Db, adminId: string) {
  const rows = await d.query<{ id: string; first_name: string; last_name: string; email: string | null; contact_note: string | null; display_label_override: string | null }>(
    `select g.id, p.first_name, p.last_name, p.email, p.contact_note, p.display_label_override
       from social.guests g join social.guest_private p on p.guest_id = g.id
      where g.is_test = false order by lower(p.first_name), lower(p.last_name)`,
  );
  await audit(d, adminId, "guests_exported", "guest", null, { count: rows.length });
  return [
    ["guest_id", "first_name", "last_name", "email", "contact_note", "display_label_override"],
    ...rows.map((r) => [r.id, r.first_name, r.last_name, r.email ?? "", r.contact_note ?? "", r.display_label_override ?? ""]),
  ];
}

// ---------------------------------------------------------------------------
// Profile requests
// ---------------------------------------------------------------------------

export async function listRequests(d: Db) {
  const rows = await d.query<{
    id: string;
    reference: string;
    first_name: string;
    last_name: string;
    email: string;
    phone: string | null;
    instagram: string | null;
    status: string;
    admin_note: string | null;
    created_at: string;
    decided_at: string | null;
    guest_id: string | null;
  }>(
    `select id, reference, first_name, last_name, email, phone, instagram, status, admin_note, created_at, decided_at, guest_id
       from social.profile_requests order by (status = 'pending') desc, created_at desc limit 500`,
  );
  const existing = await existingForImport(d);
  return rows.map((r) => ({
    ...r,
    // Possible duplicates: same email, or the same first and last name.
    matches: existing
      .filter(
        (e) =>
          (e.email && e.email.toLowerCase() === r.email.toLowerCase()) ||
          (nameKey(e.firstName) === nameKey(r.first_name) && nameKey(e.lastName) === nameKey(r.last_name)),
      )
      .map((e) => ({ id: e.id, name: `${e.firstName} ${e.lastName}`.trim(), email: e.email })),
  }));
}

/**
 * Approve: either create a new guest from the request, or attach it to an
 * existing guest the admin picked. A code is issued only for a new guest or
 * one who has none — the admin then contacts the person with it.
 */
export async function approveRequest(d: Db, adminId: string, requestId: string, linkGuestId: string | null, note: string | null) {
  const guestId = await d.tx(async (t) => {
    const [r] = await t.query<{ first_name: string; last_name: string; email: string; phone: string | null; instagram: string | null; status: string }>(
      `select first_name, last_name, email, phone, instagram, status from social.profile_requests where id = $1 for update`,
      [requestId],
    );
    if (!r) throw new HttpError(404, "not_found", "Request not found.");
    if (r.status !== "pending") throw new HttpError(409, "decided", "This request has already been decided.");
    let id = linkGuestId;
    if (id) {
      const [g] = await t.query(`select 1 from social.guests where id = $1`, [id]);
      if (!g) throw new HttpError(404, "not_found", "That guest no longer exists.");
    } else {
      id = randomId();
      await t.query(`insert into social.guests (id, display_label, first_key) values ($1, $2, $3)`, [id, r.first_name, nameKey(r.first_name)]);
      await t.query(
        `insert into social.guest_private (guest_id, first_name, last_name, last_key, email, phone, instagram, contact_note)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, r.first_name, r.last_name, lastKey(r.last_name), r.email, r.phone, r.instagram, "From a profile request"],
      );
      await relabelAll(t);
    }
    await t.query(
      `update social.profile_requests set status = 'approved', guest_id = $2, admin_note = $3, decided_by = $4, decided_at = now() where id = $1`,
      [requestId, id, note, adminId],
    );
    await audit(t, adminId, "request_approved", "request", requestId, { guestId: id, linked: Boolean(linkGuestId) });
    return id;
  });
  const codes = await issueCodes(d, adminId, [guestId], "missing");
  return { guestId, code: codes[0]?.code ?? null };
}

export async function rejectRequest(d: Db, adminId: string, requestId: string, note: string | null) {
  const rows = await d.query(
    `update social.profile_requests set status = 'rejected', admin_note = $2, decided_by = $3, decided_at = now()
      where id = $1 and status = 'pending' returning id`,
    [requestId, note, adminId],
  );
  if (!rows.length) throw new HttpError(409, "decided", "This request has already been decided.");
  await audit(d, adminId, "request_rejected", "request", requestId);
}

/**
 * A new guest profile from the tagging screen: just a name, split into first
 * name and surname at the first space. No email and no code yet; issue one
 * from Guests when they need to sign in.
 */
export async function createGuestFromName(d: Db, adminId: string, fullName: string) {
  const name = tidyName(fullName);
  const [first, ...rest] = name.split(" ");
  const last = rest.join(" ");
  if (!nameKey(first)) throw new HttpError(400, "no_name", "Type their name first.");
  if (first.length > 60 || last.length > 80) throw new HttpError(400, "too_long", "That name is too long.");
  return d.tx(async (t) => {
    const id = randomId();
    await t.query(`insert into social.guests (id, display_label, first_key) values ($1, $2, $3)`, [id, first, nameKey(first)]);
    await t.query(
      `insert into social.guest_private (guest_id, first_name, last_name, last_key, contact_note) values ($1, $2, $3, $4, $5)`,
      [id, first, last, lastKey(last), "Added while tagging a photo"],
    );
    await relabelAll(t);
    await audit(t, adminId, "guest_created_from_tagging", "guest", id);
    const [g] = await t.query<{ label: string }>(`select display_label as label from social.guests where id = $1`, [id]);
    return { id, label: g.label, full_name: name };
  });
}
