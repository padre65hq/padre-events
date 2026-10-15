/**
 * Guest CSV import — parsing, column mapping and row analysis. Pure functions
 * (no database), so the rules are tested directly in import.test.ts; the
 * database side lives in admin-guests.ts.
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
};

export type RowKind = "create" | "update" | "email_match" | "name_match" | "error";

export type Analysed = {
  row: number; // 1-based, as a spreadsheet shows it (header is row 1)
  firstName: string;
  lastName: string;
  email: string | null;
  contactNote: string | null;
  labelOverride: string | null;
  guestId: string | null;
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

export function analyse(rows: string[][], mapping: Mapping, existing: Existing[]): Analysed[] {
  const byId = new Map(existing.map((e) => [e.id.toLowerCase(), e]));
  const byEmail = new Map(existing.filter((e) => e.email).map((e) => [e.email!.toLowerCase(), e]));
  const byName = new Map<string, Existing[]>();
  for (const e of existing) {
    const k = `${nameKey(e.firstName)}|${nameKey(e.lastName)}`;
    byName.set(k, [...(byName.get(k) ?? []), e]);
  }
  const cell = (r: string[], f: Field) => (mapping[f] === undefined ? "" : (r[mapping[f]!] ?? "").trim());

  const seenIds = new Set<string>();
  const seenEmails = new Map<string, number>();

  return rows.map((r, i) => {
    const problems: string[] = [];
    const warnings: string[] = [];
    let first = tidyName(cell(r, "first_name"));
    let last = tidyName(cell(r, "last_name"));
    if (!first && mapping.full_name !== undefined) {
      const parts = tidyName(cell(r, "full_name")).split(" ");
      first = parts.shift() ?? "";
      last = parts.join(" ");
    }
    const emailRaw = cell(r, "email").toLowerCase();
    const email = emailRaw || null;
    const note = cell(r, "contact_note").replace(/\s+/g, " ") || null;
    const label = tidyName(cell(r, "display_label_override")) || null;
    const idRaw = cell(r, "guest_id");
    const guestId = idRaw ? idRaw.toLowerCase() : null;

    if (!first) problems.push("No first name.");
    if (first.length > 60 || last.length > 60) problems.push("Name is longer than 60 characters.");
    if (BAD.test(first + last + (label ?? ""))) problems.push("Name contains characters that aren’t allowed.");
    if (/^[=+\-@]/.test(first) || /^[=+\-@]/.test(last)) problems.push("Name starts with a spreadsheet formula character.");
    if (email && !EMAIL.test(email)) problems.push("Email address doesn’t look right.");
    if (label && label.length > 40) problems.push("Label is longer than 40 characters.");
    if (note && note.length > 500) problems.push("Contact note is longer than 500 characters.");
    if (guestId && !UUID.test(guestId)) problems.push("guest_id is not a valid ID.");
    if (guestId && seenIds.has(guestId)) problems.push("Same guest_id appears twice in this file.");
    if (guestId) seenIds.add(guestId);
    if (email) {
      if (seenEmails.has(email)) warnings.push(`Same email as row ${seenEmails.get(email)}.`);
      else seenEmails.set(email, i + 2);
    }

    const base = { row: i + 2, firstName: first, lastName: last, email, contactNote: note, labelOverride: label, guestId, problems, warnings };

    if (problems.length) {
      return { ...base, kind: "error" as const, matchId: null, defaultAction: "skip", allowed: ["skip"] };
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

    const emailHit = email ? byEmail.get(email) : undefined;
    if (emailHit) {
      return {
        ...base,
        kind: "email_match" as const,
        matchId: emailHit.id,
        matchLabel: `${emailHit.firstName} ${emailHit.lastName}`.trim(),
        defaultAction: `update:${emailHit.id}`,
        allowed: [`update:${emailHit.id}`, "create", "skip"],
      };
    }

    const nameHits = byName.get(`${nameKey(first)}|${nameKey(last)}`) ?? [];
    if (nameHits.length) {
      // Never merged by name alone: skipped unless the admin says otherwise.
      return {
        ...base,
        kind: "name_match" as const,
        matchId: nameHits[0].id,
        matchLabel: `${nameHits[0].firstName} ${nameHits[0].lastName}`.trim(),
        defaultAction: "skip",
        allowed: ["skip", "create", ...nameHits.map((h) => `update:${h.id}`)],
      };
    }

    return { ...base, kind: "create" as const, matchId: null, defaultAction: "create", allowed: ["create", "skip"] };
  });
}

function emailWarnings(e: Existing, email: string | null, warnings: string[]) {
  if (!email || !e.email || email === e.email.toLowerCase()) return;
  warnings.push(
    e.emailAcknowledged
      ? "Email differs from the one this guest confirmed. Their confirmed email is kept."
      : "Email differs from the one on file. The file’s email will be used.",
  );
}
