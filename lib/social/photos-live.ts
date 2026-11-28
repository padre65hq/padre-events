import "server-only";

import { db, type Db } from "./db";
import { HttpError } from "./http";
import { audit, currentAdmin, currentGuest, requireGuest, type GuestSession } from "./session";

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

/**
 * Guest profiles that see the photos before they go live, without needing an
 * admin session in the same browser: any profile whose email belongs to an
 * active admin, plus the guest IDs listed in the `early_access_guest_ids`
 * setting (a JSON array). The list is what keeps Daniel's and Santiago's own
 * profiles in when an admin email changes.
 */
async function isAdminsGuestProfile(d: Db, guestId: string): Promise<boolean> {
  const [row] = await d.query<{ ok: boolean }>(
    `select exists (
       select 1 from social.guest_private p
         join social.admins a on lower(a.email) = lower(p.email) and a.disabled_at is null
        where p.guest_id = $1 and p.email is not null
     ) or exists (
       select 1 from social.settings s
        where s.key = 'early_access_guest_ids' and jsonb_typeof(s.value) = 'array' and s.value ? $1::text
     ) as ok`,
    [guestId],
  );
  return Boolean(row?.ok);
}

/**
 * True when this browser may see photos: they are live, it is signed in as an
 * admin, or the signed-in guest is an admin's own guest profile.
 */
export async function canSeePhotos(guestId?: string): Promise<boolean> {
  const d = await db();
  if (await photosLive(d)) return true;
  if (await currentAdmin()) return true;
  const id = guestId ?? (await currentGuest())?.guestId;
  return id ? isAdminsGuestProfile(d, id) : false;
}

/** requireGuest, plus the coming-soon gate. Use on every route that shows or adds photos. */
export async function requirePhotoGuest(): Promise<GuestSession> {
  const g = await requireGuest();
  if (!(await canSeePhotos(g.guestId))) throw new HttpError(403, "photos_not_live", "Photos aren’t available yet.");
  return g;
}
