import { after } from "next/server";

import { openAccess } from "@/lib/popup-staff/auth";
import { sdb } from "@/lib/popup-staff/db";
import { readCatalogue } from "@/lib/popup-staff/records";
import { describe, getSettings, refreshIfDue } from "@/lib/popup-staff/sync";
import { handler, json } from "@/lib/social/http";

export const preferredRegion = "dub1";
export const maxDuration = 60;

/**
 * Phones read the shared cache. If the scheduled refresh is overdue, this
 * request nudges it after responding — the lease makes sure only one runs.
 */
export const GET = handler(async () => {
  const s = await openAccess();
  const d = await sdb();
  const [cat, settings] = await Promise.all([readCatalogue(d, s.space), getSettings(d, s.space)]);
  if (settings.popup_active) {
    after(() => refreshIfDue(s.space).catch(() => {}));
  }
  return json({ ...cat, status: describe(s.space, settings) });
});
