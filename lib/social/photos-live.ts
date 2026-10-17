import "server-only";

import { db, type Db } from "./db";
import { HttpError } from "./http";
import { audit, currentAdmin, requireGuest, type GuestSession } from "./session";

/**
 * The "photos coming soon" switch. Until an admin turns it on, guests can sign
 * in but see a coming-soon screen, and the gallery, photo, comment and upload
 * routes refuse them. A browser that also holds an admin session always gets
 * through, so admins can check the gallery before it opens.
 *
 * No row, or anything other than JSON true, means not live.
 */

const KEY = "photos_live";

export async function photosLive(d: Db): Promise<boolean> {
  const [row] = await d.query<{ value: unknown }>(`select value from social.settings where key = $1`, [KEY]);
  return row?.value === true || row?.value === "true";
}

export async function setPhotosLive(d: Db, adminId: string, live: boolean) {
  await d.tx(async (t) => {
    await t.query(
      `insert into social.settings (key, value, updated_by, updated_at) values ($1, $2::jsonb, $3, now())
       on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
      [KEY, JSON.stringify(live), adminId],
    );
    await audit(t, adminId, live ? "photos_live_on" : "photos_live_off", "setting", KEY);
  });
}

/** True when this browser may see photos: they are live, or it is signed in as an admin. */
export async function canSeePhotos(): Promise<boolean> {
  if (await photosLive(await db())) return true;
  return Boolean(await currentAdmin());
}

/** requireGuest, plus the coming-soon gate. Use on every route that shows or adds photos. */
export async function requirePhotoGuest(): Promise<GuestSession> {
  const g = await requireGuest();
  if (!(await canSeePhotos())) throw new HttpError(403, "photos_not_live", "Photos aren’t available yet.");
  return g;
}
