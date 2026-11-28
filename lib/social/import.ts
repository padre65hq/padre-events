/**
 * Guest import: CSV parsing, column mapping, the Kiez RSVPs sheet, and the
 * row analysis both share. Pure functions (no database), so the rules are
 * tested directly in import.test.ts; the database side lives in
 * admin-guests.ts.
 */

import { nameKey, tidyName } from "./names.ts";

export const FIELDS = ["guest_id", "first_name", "last_name", "full_name", "email", "contact_note", "display_label_override"] as const;
export type Field = (typeof FIELDS)[number];
export type Mapping = Partial<Record<Field, number>>;

/** RFC 4180: quoted fields, doubled quotes, newlines inside quotes, CRLF or LF, a leading BOM. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
      continue;
    }
    if (c === '"' && cell === "") quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const ALIASES: Record<Field, string[]> = {
  guest_id: ["guest_id", "guestid", "id", "uuid"],
  first_name: ["first_name", "firstname", "first", "given_name", "forename"],
  last_name: ["last_name", "lastname", "last", "surname", "family_name"],
  full_name: ["full_name", "fullname", "name", "guest", "guest_name"],
  email: ["email", "e_mail", "email_address", "mail"],
  contact_note: ["contact_note", "note", "notes", "contact", "comments"],
  display_label_override: ["display_label_override", "display_label", "label", "display_name"],
};

const headerKey = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

export function guessMapping(header: string[]): Mapping {
  const keys = header.map(headerKey);
  const m: Mapping = {};
  for (const f of FIELDS) {
    const i = keys.findIndex((k) => ALIASES[f].includes(k));
    if (i >= 0) m[f] = i;
  }
  // A separate first-name column wins over a combined one.
  if (m.first_name !== undefined) delete m.full_name;
  return m;
}

export type Existing = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  emailAcknowledged: boolean;
  sourceKey?: string | null;
};

/** One person to import, from a CSV row or from the Kiez sheet. */
export type PersonIn = {
  row: number; // as the source shows it (header is row 1)
  firstName: string;
  lastName: string;
  email: string | null;
  contactNote: string | null;
  labelOverride: string | null;
  guestId: string | null;
  /** Stable source identity (e.g. kiez:<request id>:p1). A re-sync matches on this first. */
  sourceKey?: string | null;
  /** Shown in the preview, e.g. "plus one of Alex Brown". */
  context?: string;
};

export type RowKind = "create" | "update" | "linked" | "unchanged" | "email_match" | "name_match" | "error";

export type Analysed = PersonIn & {
  /** Decisions are keyed by this: the source key when there is one, else the row number. */
  key: string;
  kind: RowKind;
  matchId: string | null;
  matchLabel?: string;
  problems: string[];
  warnings: string[];
  /** What happens if the admin changes nothing. */
  defaultAction: string;
  /** Every action the admin may choose for this row. */
  allowed: string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i;
const BAD = /[<>{}\\`$|]/;

/** Splits "Lucía de la Cruz" into first "Lucía", last "de la Cruz". */
export function splitName(full: string): { first: string; last: string } {
  const parts = tidyName(full).split(" ").filter(Boolean);
  return { first: parts.shift() ?? "", last: parts.join(" ") };
}

export function analyse(rows: string[][], mapping: Mapping, existing: Existing[]): Analysed[] {
  const cell = (r: string[], f: Field) => (mapping[f] === undefined ? "" : (r[mapping[f]!] ?? "").trim());
  const people = rows.map<PersonIn>((r, i) => {
    let first = tidyName(cell(r, "first_name"));
    let last = tidyName(cell(r, "last_name"));
    if (!first && mapping.full_name !== undefined) ({ first, last } = splitName(cell(r, "full_name")));
    const idRaw = cell(r, "guest_id");
    return {
      row: i + 2,
      firstName: first,
      lastName: last,
      email: cell(r, "email").toLowerCase() || null,
      contactNote: cell(r, "contact_note").replace(/\s+/g, " ") || null,
      labelOverride: tidyName(cell(r, "display_label_override")) || null,
      guestId: idRaw ? idRaw.toLowerCase() : null,
    };
  });
  return analysePeople(people, existing);
}

export function analysePeople(people: PersonIn[], existing: Existing[]): Analysed[] {
  const byId = new Map(existing.map((e) => [e.id.toLowerCase(), e]));
  const bySource = new Map(existing.filter((e) => e.sourceKey).map((e) => [e.sourceKey!, e]));
  const byEmail = new Map(existing.filter((e) => e.email).map((e) => [e.email!.toLowerCase(), e]));
  const byName = new Map<string, Existing[]>();
  for (const e of existing) {
    const k = `${nameKey(e.firstName)}|${nameKey(e.lastName)}`;
    byName.set(k, [...(byName.get(k) ?? []), e]);
  }

  const seenIds = new Set<string>();
  const seenEmails = new Map<string, number>();
  const seenFullNames = new Map<string, string>();
  const label = (e: Existing) => `${e.firstName} ${e.lastName}`.trim();

  return people.map((p) => {
    const problems: string[] = [];
    const warnings: string[] = [];
    const { firstName: first, lastName: last, email, guestId, sourceKey } = p;
    const key = sourceKey ?? String(p.row);

    if (!first) problems.push("No first name.");
    if (first.length > 60 || last.length > 60) problems.push("Name is longer than 60 characters.");
    if (BAD.test(first + last + (p.labelOverride ?? ""))) problems.push("Name contains characters that aren’t allowed.");
    if (/^[=+\-@]/.test(first) || /^[=+\-@]/.test(last)) problems.push("Name starts with a spreadsheet formula character.");
    if (email && !EMAIL.test(email)) problems.push("Email address doesn’t look right.");
    if (p.labelOverride && p.labelOverride.length > 40) problems.push("Label is longer than 40 characters.");
    if (p.contactNote && p.contactNote.length > 500) problems.push("Contact note is longer than 500 characters.");
    if (guestId && !UUID.test(guestId)) problems.push("guest_id is not a valid ID.");
    if (guestId && seenIds.has(guestId)) problems.push("Same guest_id appears twice in this file.");
    if (guestId) seenIds.add(guestId);
    if (email) {
      if (seenEmails.has(email)) warnings.push(`Same email as row ${seenEmails.get(email)}.`);
      else seenEmails.set(email, p.row);
    }

    const base = { ...p, key, problems, warnings };
    if (problems.length) return { ...base, kind: "error" as const, matchId: null, defaultAction: "skip", allowed: ["skip"] };

    // 1. The same source row as last time: this is that person. Update only if something changed.
    const linked = sourceKey ? bySource.get(sourceKey) : undefined;
    if (linked) {
      emailWarnings(linked, email, warnings);
      const same =
        nameKey(linked.firstName) === nameKey(first) &&
        nameKey(linked.lastName) === nameKey(last) &&
        (!email || email === linked.email?.toLowerCase());
      return {
        ...base,
        kind: same ? ("unchanged" as const) : ("linked" as const),
        matchId: linked.id,
        matchLabel: label(linked),
        defaultAction: same ? "skip" : `update:${linked.id}`,
        allowed: same ? ["skip"] : [`update:${linked.id}`, "skip"],
      };
    }

    if (guestId) {
      const e = byId.get(guestId);
      if (!e) {
        problems.push("guest_id doesn’t match anyone on the list. Remove it to add this person as new.");
        return { ...base, kind: "error" as const, matchId: null, defaultAction: "skip", allowed: ["skip"] };
      }
      emailWarnings(e, email, warnings);
      return { ...base, kind: "update" as const, matchId: e.id, defaultAction: `update:${e.id}`, allowed: [`update:${e.id}`, "skip"] };
    }

    // A guest already tied to a different source row is never offered as a match.
    const free = (e: Existing) => !sourceKey || !e.sourceKey;

    const emailHit = email ? byEmail.get(email) : undefined;
    if (emailHit && free(emailHit)) {
      return {
        ...base,
        kind: "email_match" as const,
        matchId: emailHit.id,
        matchLabel: label(emailHit),
        defaultAction: `update:${emailHit.id}`,
        allowed: [`update:${emailHit.id}`, "create", "skip"],
      };
    }

    const nameHits = (byName.get(`${nameKey(first)}|${nameKey(last)}`) ?? []).filter(free);
    if (nameHits.length) {
      // Never merged by name alone: skipped unless the admin says otherwise.
      return {
        ...base,
        kind: "name_match" as const,
        matchId: nameHits[0].id,
        matchLabel: label(nameHits[0]),
        defaultAction: "skip",
        allowed: ["skip", "create", ...nameHits.map((h) => `update:${h.id}`)],
      };
    }

    // The same full name earlier in this batch (say, a plus-one who also
    // RSVP'd): probably one person, so skipped unless the admin says otherwise.
    const full = last ? `${nameKey(first)}|${nameKey(last)}` : null;
    if (full && seenFullNames.has(full)) {
      warnings.push(`Same name as ${seenFullNames.get(full)}, earlier in this list.`);
      return { ...base, kind: "create" as const, matchId: null, defaultAction: "skip", allowed: ["skip", "create"] };
    }
    if (full) seenFullNames.set(full, p.context ? `${first} ${last} (${p.context})` : `row ${p.row}`);

    return { ...base, kind: "create" as const, matchId: null, defaultAction: "create", allowed: ["create", "skip"] };
  });
}

function emailWarnings(e: Existing, email: string | null, warnings: string[]) {
  if (!email || !e.email || email === e.email.toLowerCase()) return;
  warnings.push(
    e.emailAcknowledged
      ? "Email differs from the one this guest confirmed. Their confirmed email is kept."
      : "Email differs from the one on file. The new email will be used.",
  );
}

// ---------------------------------------------------------------------------
// Kiez RSVPs sheet → people
// ---------------------------------------------------------------------------

/**
 * Columns of the "Kiez RSVPs" tab (see lib/kiez-sheets.ts): C name, E email,
 * J request id, L–U plus-one names (no emails). Rows added to the sheet by
 * hand have no request id, so they are keyed by their name instead.
 */
export function kiezPeople(rows: string[][]): PersonIn[] {
  const out: PersonIn[] = [];
  rows.forEach((cells, i) => {
    const row = i + 2;
    const name = tidyName(cells[2] ?? "");
    if (!name) return;
    const requestId = (cells[9] ?? "").trim();
    const base = requestId ? `kiez:${requestId}` : `kiez:manual:${nameKey(name).replace(/\s+/g, "-")}`;
    const { first, last } = splitName(name);
    out.push({
      row,
      firstName: first,
      lastName: last,
      email: (cells[4] ?? "").trim().toLowerCase() || null,
      contactNote: requestId ? "Kiez RSVP" : "Kiez RSVP (added to the sheet by hand)",
      labelOverride: null,
      guestId: null,
      sourceKey: base,
    });
    for (let n = 1; n <= 10; n++) {
      const plus = tidyName(cells[10 + n] ?? "");
      if (!plus) continue;
      const split = splitName(plus);
      out.push({
        row,
        firstName: split.first,
        lastName: split.last,
        email: null,
        contactNote: `Plus one of ${name}`,
        labelOverride: null,
        guestId: null,
        sourceKey: `${base}:p${n}`,
        context: `plus one of ${name}`,
      });
    }
  });
  return out;
}
