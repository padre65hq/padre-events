import "server-only";

import { sheetsFetch } from "@/lib/sheets";

import { HttpError } from "./http";

/**
 * Reads the guest sheet with the site's own Google service account (the one
 * that already writes Kiez RSVPs), so the sheet never needs public link
 * sharing. Read-only: nothing here writes to the sheet.
 *
 *   SOCIAL_GUEST_SHEET_ID   the spreadsheet (defaults to the Kiez sheet)
 *   SOCIAL_GUEST_SHEET_TAB  the tab (defaults to "Kiez RSVPs")
 */
export async function readGuestSheet(): Promise<{ rows: string[][]; tab: string }> {
  const id = process.env.SOCIAL_GUEST_SHEET_ID || process.env.GOOGLE_KIEZ_SHEET_ID || process.env.GOOGLE_POPUP_SHEET_ID;
  const tab = process.env.SOCIAL_GUEST_SHEET_TAB || "Kiez RSVPs";
  // Development only: with no Google credentials on this machine, a CSV export
  // of the tab at .social-data/guest-sheet.csv (git- and deploy-ignored) stands in.
  if (!process.env.VERCEL && !process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL) {
    const { readFile } = await import("node:fs/promises");
    const path = await import("node:path");
    const { parseCsv } = await import("./import");
    try {
      const text = await readFile(path.join(process.cwd(), ".social-data", "guest-sheet.csv"), "utf8");
      return { rows: parseCsv(text).slice(1), tab: `${tab} (local copy)` };
    } catch {
      throw new HttpError(503, "no_sheet", "No Google credentials here and no .social-data/guest-sheet.csv to stand in.");
    }
  }
  if (!id || !process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL) {
    throw new HttpError(503, "no_sheet", "The guest sheet isn’t connected on this server.");
  }
  let res: Response;
  try {
    res = await sheetsFetch(`/values/${encodeURIComponent(tab)}!A2:U?majorDimension=ROWS`, undefined, id);
  } catch {
    throw new HttpError(502, "sheet_unreachable", "Couldn’t reach Google Sheets. Try again in a minute.");
  }
  if (res.status === 403 || res.status === 404) {
    throw new HttpError(
      502,
      "sheet_no_access",
      `The site can’t open the guest sheet. In Google Sheets, click Share and add ${process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL} as a Viewer.`,
    );
  }
  if (res.status === 400) throw new HttpError(502, "sheet_no_tab", `The sheet has no tab called “${tab}”.`);
  if (!res.ok) throw new HttpError(502, "sheet_error", `Google Sheets answered ${res.status}. Try again.`);
  const data = (await res.json()) as { values?: string[][] };
  return { rows: data.values ?? [], tab };
}
