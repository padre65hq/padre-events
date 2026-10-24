import "server-only";

import type { Db } from "./db";
import { HttpError } from "./http";
import { ensureRanking, orderedPhotoIds } from "./ranking";
import { randomId } from "./secrets";
import { storage } from "./storage";

export type Tab = "yours" | "all";

const SNAPSHOT_HOURS = 6;
const SHOW_PRODUCT_TAGS = false;
const VISIBLE = `p.status = 'published' and p.processing = 'ready'`;

export async function pageSize(d: Db): Promise<number> {
  const [row] = await d.query<{ value: number }>(`select value from social.settings where key = 'gallery_page_size'`);
  const n = Number(row?.value ?? 24);
  return Number.isInteger(n) && n >= 6 && n <= 96 ? n : 24;
}

/**
 * The ordered list a guest is paging through. Reused while it is fresh, so a
 * ranking rebuild mid-browse cannot duplicate or skip a photo across pages;
 * a refresh without a snapshot id starts a new one with the current order.
 */
export async function snapshot(d: Db, guestId: string, tab: Tab, snapId?: string | null) {
  if (snapId && /^[0-9a-f-]{36}$/i.test(snapId)) {
    const [row] = await d.query<{ id: string; photo_ids: string[] }>(
      `select id, photo_ids from social.gallery_snapshots
        where id = $1 and guest_id = $2 and tab = $3 and created_at > now() - make_interval(hours => $4::int)`,
      [snapId, guestId, tab, SNAPSHOT_HOURS],
    );
    if (row) return { id: row.id, ids: row.photo_ids };
  }
  await ensureRanking(d);
  const ids = await orderedPhotoIds(d, tab === "yours" ? guestId : undefined);
  const id = randomId();
  await d.query(`insert into social.gallery_snapshots (id, guest_id, tab, photo_ids) values ($1, $2, $3, $4)`, [
    id,
    guestId,
    tab,
    ids,
  ]);
  return { id, ids };
}

export async function taggedCount(d: Db, guestId: string): Promise<number> {
  const [row] = await d.query<{ n: number }>(
    `select count(*)::int as n from social.people_tags t join social.photos p on p.id = t.photo_id
      where t.guest_id = $1 and ${VISIBLE}`,
    [guestId],
  );
  return row.n;
}

type Card = {
  id: string;
  w: number;
  h: number;
  thumb: string;
  likes: number;
  comments: number;
  liked: boolean;
};

async function cards(d: Db, guestId: string, ids: string[]): Promise<Card[]> {
  if (!ids.length) return [];
  const rows = await d.query<{
    id: string;
    width: number;
    height: number;
    object_key: string;
    likes: number;
    comments: number;
    liked: boolean;
  }>(
    `select p.id, p.width, p.height, v.object_key,
       (select count(*)::int from social.likes l where l.photo_id = p.id) as likes,
       (select count(*)::int from social.comments c where c.photo_id = p.id and c.deleted_at is null) as comments,
       exists (select 1 from social.likes l where l.photo_id = p.id and l.guest_id = $2) as liked
       from social.photos p join social.media_variants v on v.photo_id = p.id and v.variant = 'thumb'
      where p.id = any($1::uuid[]) and ${VISIBLE}`,
    [ids, guestId],
  );
  const s = await storage();
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: Card[] = [];
  // Keep snapshot order; anything withdrawn since simply drops out.
  for (const id of ids) {
    const r = byId.get(id);
    if (!r) continue;
    out.push({
      id: r.id,
      w: r.width,
      h: r.height,
      thumb: await s.signedGet(r.object_key),
      likes: r.likes,
      comments: r.comments,
      liked: r.liked,
    });
  }
  return out;
}

export async function galleryPage(d: Db, guestId: string, tab: Tab, page: number, snapId?: string | null) {
  const snap = await snapshot(d, guestId, tab, snapId);
  const size = await pageSize(d);
  const pages = Math.max(1, Math.ceil(snap.ids.length / size));
  const p = Math.min(Math.max(1, page), pages);
  const slice = snap.ids.slice((p - 1) * size, p * size);
  return { snap: snap.id, tab, page: p, pages, total: snap.ids.length, pageSize: size, items: await cards(d, guestId, slice) };
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

async function visibleSet(d: Db, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await d.query<{ id: string }>(
    `select p.id from social.photos p where p.id = any($1::uuid[]) and ${VISIBLE}`,
    [ids],
  );
  return new Set(rows.map((r) => r.id));
}

/** Nearest still-visible neighbours in the snapshot, crossing page boundaries. */
async function neighbours(d: Db, ids: string[], index: number) {
  const window = 12;
  const before = ids.slice(Math.max(0, index - window), index).reverse();
  const after = ids.slice(index + 1, index + 1 + window);
  const vis = await visibleSet(d, [...before, ...after]);
  return { prev: before.find((id) => vis.has(id)) ?? null, next: after.find((id) => vis.has(id)) ?? null };
}

export async function photoDetail(d: Db, guestId: string, photoId: string, tab: Tab, snapId?: string | null) {
  const [row] = await d.query<{
    id: string;
    width: number;
    height: number;
    original_filename: string | null;
    likes: number;
    comments: number;
    liked: boolean;
  }>(
    `select p.id, p.width, p.height, p.original_filename,
       (select count(*)::int from social.likes l where l.photo_id = p.id) as likes,
       (select count(*)::int from social.comments c where c.photo_id = p.id and c.deleted_at is null) as comments,
       exists (select 1 from social.likes l where l.photo_id = p.id and l.guest_id = $2) as liked
       from social.photos p where p.id = $1 and ${VISIBLE}`,
    [photoId, guestId],
  );
  if (!row) throw new HttpError(404, "not_found", "This photo is not available.");

  const variants = await d.query<{ variant: string; object_key: string; content_type: string; bytes: number }>(
    `select variant, object_key, content_type, bytes::int as bytes from social.media_variants where photo_id = $1`,
    [photoId],
  );
  const preview = variants.find((v) => v.variant === "preview");
  const original = variants.find((v) => v.variant === "original");
  if (!preview || !original) throw new HttpError(404, "not_found", "This photo is not available.");

  const snap = await snapshot(d, guestId, tab, snapId);
  const index = snap.ids.indexOf(photoId);
  const size = await pageSize(d);
  const nav = index >= 0 ? await neighbours(d, snap.ids, index) : { prev: null, next: null };

  const people = await d.query<{ id: string; label: string; x: number; y: number; dx: number; dy: number }>(
    `select g.id, g.display_label as label, t.x, t.y, t.label_dx as dx, t.label_dy as dy from social.people_tags t
       join social.guests g on g.id = t.guest_id where t.photo_id = $1 order by t.x`,
    [photoId],
  );
  // Product tags are hidden from guests (Daniel, 24 Oct 2026). Admins still
  // place them in the editor; set SHOW_PRODUCT_TAGS to true to show them again.
  const products = SHOW_PRODUCT_TAGS
    ? await d.query<{ id: string; name: string; url: string; x: number; y: number; dx: number; dy: number }>(
        `select pr.id, pr.name, pr.url, t.x, t.y, t.label_dx as dx, t.label_dy as dy from social.product_tags t
           join social.products pr on pr.id = t.product_id where t.photo_id = $1 and pr.active order by t.x`,
        [photoId],
      )
    : [];

  const s = await storage();
  return {
    id: row.id,
    w: row.width,
    h: row.height,
    preview: await s.signedGet(preview.object_key),
    likes: row.likes,
    comments: row.comments,
    liked: row.liked,
    download: { bytes: original.bytes, type: original.content_type },
    previewBytes: preview.bytes,
    tags: { people, products },
    snap: snap.id,
    tab,
    position: index >= 0 ? { index: index + 1, total: snap.ids.length, page: Math.floor(index / size) + 1 } : null,
    prev: nav.prev,
    next: nav.next,
  };
}

export async function assertVisible(d: Db, photoId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(photoId)) throw new HttpError(404, "not_found", "This photo is not available.");
  const [row] = await d.query(`select 1 from social.photos p where p.id = $1 and ${VISIBLE}`, [photoId]);
  if (!row) throw new HttpError(404, "not_found", "This photo is not available.");
}
