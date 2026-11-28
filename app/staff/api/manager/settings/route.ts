import { after } from "next/server";
import { z } from "zod";

import { requireStaff } from "@/lib/popup-staff/auth";
import { sdb, t } from "@/lib/popup-staff/db";
import { describe, getSettings, refreshNow } from "@/lib/popup-staff/sync";
import { handler, HttpError, json, readJson } from "@/lib/social/http";

export const preferredRegion = "dub1";
export const maxDuration = 60;

const Body = z.object({
  location: z.object({ id: z.string().min(1).max(100), name: z.string().max(200) }).optional(),
  popupActive: z.boolean().optional(),
  demoOutage: z.boolean().optional(),
});

export const PATCH = handler(async (req: Request) => {
  const s = await requireStaff("manager");
  const body = await readJson(req, Body, 1024);
  if (body.demoOutage !== undefined && s.space !== "demo") throw new HttpError(400, "demo_only");
  const d = await sdb();
  const before = await getSettings(d, s.space);

  const newLocation = Boolean(body.location && body.location.id !== before.location_id);
  if (newLocation) {
    // Figures from the old location must never be shown as the pop-up's.
    await d.tx(async (tx) => {
      await tx.query(
        `update ${t(s.space, "settings")} set location_id = $1, location_name = $2,
           stock_synced_at = null, stock_error = null, stock_error_at = null where id`,
        [body.location!.id, body.location!.name],
      );
      await tx.query(`delete from ${t(s.space, "stock")}`);
    });
  }
  if (body.popupActive !== undefined) {
    await d.query(`update ${t(s.space, "settings")} set popup_active = $1 where id`, [body.popupActive]);
  }
  if (body.demoOutage !== undefined) {
    await d.query(`update ${t(s.space, "settings")} set demo_outage = $1 where id`, [body.demoOutage]);
  }

  // Immediate refresh when pop-up mode goes on or the location changes.
  const turnedOn = body.popupActive === true && !before.popup_active;
  let refresh: Awaited<ReturnType<typeof refreshNow>> | null = null;
  if (turnedOn || newLocation) {
    refresh = await refreshNow(s.space, { catalogue: newLocation || !before.catalogue_synced_at });
    if ("busy" in refresh) after(() => refreshNow(s.space, { catalogue: false }).catch(() => {}));
  }
  return json({ status: describe(s.space, await getSettings(d, s.space)), refresh });
});
