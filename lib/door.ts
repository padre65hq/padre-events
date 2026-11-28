import "server-only";

import { ensureTab, sheetsFetch } from "@/lib/sheets";
import { MAX_PLUS_ONES } from "@/lib/kiez-sheets";

/* -----------------------------------------------------------------------------
 * The door list for Padre65 × Kiez (17 October 2026) — events.padre65.com/kiez-guestlist.
 *
 * Guests are read from the "Kiez RSVPs" tab: every RSVP plus each of their
 * plus-ones, each listed as a guest in their own right (they may arrive
 * separately). Only the sheet records whose plus-one they were. The browser only ever receives a short display name (first name
 * and just enough of the surname to tell two guests apart), a key, and the
 * arrival time. Email, phone and full surnames never leave the server.
 *
 * Arrivals are written to their own tab, "Door arrivals", one row per guest.
 * Unmarking a guest keeps the row and changes its status, so the sheet shows
 * that it happened and when.
 *
 * `test` writes to "Door arrivals (test)" instead (visit /kiez-guestlist?test=door).
' *
 * There is no sign-in: anyone with the link can see the short names and mark
 * arrivals. That was Daniel's call for one night's door.
 * -------------------------------------------------------------------------- */

const GUEST_TAB = "Kiez RSVPs";
const ARRIVALS_TAB = "Door arrivals";

const ARRIVALS_HEADER = [
  "Arrived at (UK)",
  "Name",
  "Plus one of",
  "Status",
  "Last change (UK)",
  "Guest key",
  "Arrived at (UTC)",
] as const;

function sheetId(): string {
  const id = process.env.GOOGLE_KIEZ_SHEET_ID || process.env.GOOGLE_POPUP_SHEET_ID;
  if (!id) throw new Error("GOOGLE_KIEZ_SHEET_ID is not set.");
  return id;
}

function arrivalsTab(test: boolean): string {
  return test ? `${ARRIVALS_TAB} (test)` : ARRIVALS_TAB;
}

/* -----------------------------------------------------------------------------
 * Names
 * -------------------------------------------------------------------------- */

type FullGuest = {
  key: string;
  first: string;
  rest: string;
  fullName: string;
  /** The RSVP's own key and full name, for a plus-one. */
  hostKey: string | null;
  hostFullName: string;
};

export type DoorGuest = {
  key: string;
  name: string;
  arrivedAt: string | null;
};

function tidy(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

function capitalise(word: string): string {
  return word ? word.charAt(0).toLocaleUpperCase("en-GB") + word.slice(1) : word;
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * First name, plus the shortest start of the surname that no other guest with
 * the same first name shares — at least its initial. "Rob P." and "Rob Pa."
 * only when there are two Robs whose surnames both start with P.
 */
function displayNames(guests: FullGuest[]): Map<string, string> {
  const groups = new Map<string, FullGuest[]>();
  for (const g of guests) {
    const k = fold(g.first);
    groups.set(k, [...(groups.get(k) ?? []), g]);
  }
  const out = new Map<string, string>();
  for (const group of groups.values()) {
    for (const g of group) {
      const first = capitalise(g.first);
      if (!g.rest) {
        out.set(g.key, first);
        continue;
      }
      const mine = fold(g.rest);
      const others = group.filter((o) => o !== g).map((o) => fold(o.rest));
      let length = 1;
      while (length < mine.length && others.some((o) => o.slice(0, length) === mine.slice(0, length))) length++;
      const part = capitalise(g.rest.slice(0, length));
      out.set(g.key, length < g.rest.length ? `${first} ${part.trimEnd()}.` : `${first} ${part}`);
    }
  }
  return out;
}

/* -----------------------------------------------------------------------------
 * Sheet
 * -------------------------------------------------------------------------- */

type ArrivalRow = { rowNumber: number; key: string; arrivedAtIso: string | null };

function ukTime(date = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

function parseGuests(rows: string[][]): FullGuest[] {
  const guests: FullGuest[] = [];
  rows.forEach((cells, index) => {
    const name = tidy(cells[2] ?? "");
    if (!name) return;
    const base = tidy(cells[9] ?? "") || `row${index + 2}`;
    const [first, ...rest] = name.split(" ");
    guests.push({ key: base, first, rest: rest.join(" "), fullName: name, hostKey: null, hostFullName: "" });
    for (let i = 0; i < MAX_PLUS_ONES; i++) {
      const plus = tidy(cells[11 + i] ?? "");
      if (!plus) continue;
      const [pf, ...pr] = plus.split(" ");
      guests.push({ key: `${base}+${i + 1}`, first: pf, rest: pr.join(" "), fullName: plus, hostKey: base, hostFullName: name });
    }
  });
  return guests;
}

/** A is the readable UK time; G carries the same moment as ISO for the page. */
function parseArrivals(rows: string[][]): Map<string, ArrivalRow> {
  const map = new Map<string, ArrivalRow>();
  rows.forEach((cells, index) => {
    const key = cells[5] ?? "";
    if (!key || map.has(key)) return;
    const arrived = (cells[3] ?? "") === "Arrived";
    map.set(key, { rowNumber: index + 2, key, arrivedAtIso: arrived ? cells[6] || new Date().toISOString() : null });
  });
  return map;
}

async function readBoth(test: boolean): Promise<{ guests: FullGuest[]; arrivals: Map<string, ArrivalRow> }> {
  const tab = arrivalsTab(test);
  await ensureTab(tab, ARRIVALS_HEADER, sheetId());
  const ranges = [`${GUEST_TAB}!A2:U`, `${tab}!A2:G`].map((r) => `ranges=${encodeURIComponent(r)}`).join("&");
  const response = await sheetsFetch(`/values:batchGet?${ranges}&majorDimension=ROWS`, undefined, sheetId());
  if (!response.ok) throw new Error(`Door read failed (${response.status})`);
  const data = (await response.json()) as { valueRanges?: { values?: string[][] }[] };
  return {
    guests: parseGuests(data.valueRanges?.[0]?.values ?? []),
    arrivals: parseArrivals(data.valueRanges?.[1]?.values ?? []),
  };
}

export async function readDoorList(test: boolean): Promise<DoorGuest[]> {
  const { guests, arrivals } = await readBoth(test);
  const names = displayNames(guests);
  return guests
    .map((g) => ({
      key: g.key,
      name: names.get(g.key) ?? capitalise(g.first),
      arrivedAt: arrivals.get(g.key)?.arrivedAtIso ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "en-GB", { sensitivity: "base" }));
}

/** Marks one guest in or out. Returns the arrival time now recorded (null = out). */
export async function setArrived(key: string, arrived: boolean, test: boolean): Promise<string | null> {
  const { guests, arrivals } = await readBoth(test);
  const guest = guests.find((g) => g.key === key);
  if (!guest) throw new Error("unknown_guest");

  const now = new Date();
  const iso = now.toISOString();
  const tab = arrivalsTab(test);
  const existing = arrivals.get(key);

  if (existing) {
    // Already in that state: nothing to write, keep the original time.
    if (arrived && existing.arrivedAtIso) return existing.arrivedAtIso;
    if (!arrived && !existing.arrivedAtIso) return null;
  } else if (!arrived) {
    return null;
  }

  const row = [
    arrived ? ukTime(now) : "",
    guest.fullName,
    guest.hostFullName,
    arrived ? "Arrived" : "Unmarked",
    ukTime(now),
    key,
    arrived ? iso : "",
  ];

  const response = existing
    ? await sheetsFetch(
        `/values/${encodeURIComponent(tab)}!A${existing.rowNumber}:G${existing.rowNumber}?valueInputOption=RAW`,
        { method: "PUT", body: JSON.stringify({ values: [row] }) },
        sheetId(),
      )
    : await sheetsFetch(
        `/values/${encodeURIComponent(tab)}!A:G:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        { method: "POST", body: JSON.stringify({ values: [row] }) },
        sheetId(),
      );
  if (!response.ok) throw new Error(`Door write failed (${response.status})`);
  return arrived ? iso : null;
}
