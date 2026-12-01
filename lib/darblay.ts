import "server-only";

import { upsertDarblayCustomer, type DarblayEntry } from "@/lib/darblay-shopify";
import { gql, shopifyConfigured } from "@/lib/popup-staff/shopify";
import { ensureTab, POPUP_HEADER_ROW, POPUP_TAB, popupSheetId, sheetsFetch } from "@/lib/sheets";

/**
 * D'Arblay pop-up RSVPs (/darblay): the sheet side and the Shopify hand-off.
 *
 * Rows live in the pop-up spreadsheet's Signups tab (Source "darblay"). One row per
 * email: a second RSVP from the same address returns the first row, and only adds
 * the newsletter tick if they gave it this time. Column J records whether the person
 * reached Shopify; the staff app's minute timer (/staff/api/cron) retries failures.
 */

const SOURCE = "darblay";
const MAX_ATTEMPTS = 6;

export type DarblayRow = {
  rowNumber: number;
  createdAt: string;
  name: string;
  email: string;
  newsletter: string;
  shopify: string;
};

async function readRows(): Promise<DarblayRow[]> {
  const id = popupSheetId();
  await ensureTab(POPUP_TAB, POPUP_HEADER_ROW, id);
  const res = await sheetsFetch(`/values/${encodeURIComponent(POPUP_TAB)}!A2:J?majorDimension=ROWS`, undefined, id);
  if (!res.ok) throw new Error(`Popup sheet read failed (${res.status})`);
  const data = (await res.json()) as { values?: string[][] };
  const out: DarblayRow[] = [];
  (data.values ?? []).forEach((cells, i) => {
    const [createdAt = "", name = "", email = "", , , source = "", , , newsletter = "", shopify = ""] = cells;
    if (source === SOURCE) out.push({ rowNumber: i + 2, createdAt, name, email, newsletter, shopify });
  });
  return out;
}

export async function findDarblayRow(email: string): Promise<DarblayRow | null> {
  const want = email.trim().toLowerCase();
  return (await readRows()).find((r) => r.email.trim().toLowerCase() === want) ?? null;
}

async function setCell(column: "I" | "J", rowNumber: number, value: string): Promise<void> {
  const id = popupSheetId();
  const res = await sheetsFetch(
    `/values/${encodeURIComponent(POPUP_TAB)}!${column}${rowNumber}:${column}${rowNumber}?valueInputOption=RAW`,
    { method: "PUT", body: JSON.stringify({ values: [[value]] }) },
    id,
  );
  if (!res.ok) throw new Error(`Popup sheet update failed (${res.status})`);
}

/** Records the newsletter tick on an existing row (a repeat RSVP that ticked this time). */
export async function addNewsletterTick(rowNumber: number): Promise<void> {
  const at = new Date().toISOString().replace("T", " ").slice(0, 19);
  await setCell("I", rowNumber, `Yes — ${at}`);
}

function attemptsOf(cell: string): number {
  const m = cell.match(/^Failed (\d+)/);
  return m ? Number(m[1]) : 0;
}

/**
 * Sends one RSVP to Shopify and writes the outcome to column J. Never throws: the
 * visitor already has their answer, and a failure is retried by the minute timer.
 */
export async function sendDarblayToShopify(rowNumber: number, entry: DarblayEntry, previous = ""): Promise<void> {
  let result: string;
  if (!shopifyConfigured()) {
    result = `Failed ${attemptsOf(previous) + 1}: Shopify isn't connected.`;
  } else {
    try {
      await upsertDarblayCustomer(entry, gql);
      result = "Sent";
    } catch (err) {
      // Never log the person's details; the Shopify message is enough.
      const msg = err instanceof Error ? err.message : "Unexpected error.";
      console.error(`[darblay] RSVP not sent to Shopify: ${msg}`);
      result = `Failed ${attemptsOf(previous) + 1}: ${msg.slice(0, 200)}`;
    }
  }
  try {
    await setCell("J", rowNumber, result);
  } catch (err) {
    console.error("[darblay] could not record the Shopify result:", err instanceof Error ? err.message : "unknown");
  }
}

/** sheet "YYYY-MM-DD HH:MM:SS" (UTC) -> ISO */
const iso = (s: string) => (s ? `${s.replace(" ", "T")}Z` : new Date().toISOString());

/**
 * Minute timer: retries RSVPs that didn't reach Shopify (column J "Failed …", or
 * still blank ten minutes after the RSVP), a few at a time, up to MAX_ATTEMPTS each.
 */
export async function retryDarblayShopify(): Promise<number> {
  if (!process.env.GOOGLE_POPUP_SHEET_ID || !shopifyConfigured()) return 0;
  const tenMinutesAgo = Date.now() - 10 * 60_000;
  const due = (await readRows())
    .filter((r) =>
      r.shopify.startsWith("Failed")
        ? attemptsOf(r.shopify) < MAX_ATTEMPTS
        : r.shopify === "" && Date.parse(iso(r.createdAt)) < tenMinutesAgo,
    )
    .slice(0, 3);
  for (const r of due) {
    await sendDarblayToShopify(
      r.rowNumber,
      { name: r.name, email: r.email, newsletter: r.newsletter.startsWith("Yes"), at: iso(r.createdAt) },
      r.shopify,
    );
  }
  return due.length;
}
