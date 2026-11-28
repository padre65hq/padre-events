import "server-only";

import type { Db } from "./db";
import { HttpError } from "./http";
import { rotateOriginal, storePhotoMedia } from "./media";
import { notifyTagged, notifyUploadDecision } from "./notify";
import { randomId } from "./secrets";
import { audit } from "./session";
import { storage } from "./storage";

export type PhotoFilter = "drafts" | "published" | "failed" | "all";

const FILTER_WHERE: Record<PhotoFilter, string> = {
  drafts: `p.status in ('pending_review', 'unpublished', 'rejected') and p.processing = 'ready'`,
  published: `p.status = 'published'`,
  failed: `p.processing = 'failed' or p.status = 'uploading'`,
  all: `p.status <> 'deleted'`,
};
const LIST_ORDER = `p.editorial_rank asc nulls last, p.created_at desc, p.id`;

/**
 * The photos either side of this one in the admin list (same filter, same
 * order), for Previous / Next in the editor.
 */
export async function photoNeighbours(d: Db, photoId: string, filter: PhotoFilter) {
  const [row] = await d.query<{ prev: string | null; next: string | null; pos: number; total: number }>(
    `select prev, next, pos::int, total::int from (
       select p.id,
              lag(p.id) over (order by ${LIST_ORDER}) as prev,
              lead(p.id) over (order by ${LIST_ORDER}) as next,
              row_number() over (order by ${LIST_ORDER}) as pos,
              count(*) over () as total
         from social.photos p where ${FILTER_WHERE[filter]}
     ) x where id = $1`,
    [photoId],
  );
  return row ?? { prev: null, next: null, pos: 0, total: 0 };
}

export async function listPhotos(d: Db, filter: PhotoFilter) {
  const where = FILTER_WHERE[filter];
  const rows = await d.query<{
    id: string;
    status: string;
    processing: string;
    original_filename: string | null;
    width: number | null;
    height: number | null;
    editorial_rank: number | null;
    no_tags_ack: boolean;
    created_at: string;
    published_at: string | null;
    thumb_key: string | null;
    people: number;
    products: number;
    likes: number;
    comments: number;
    job_id: string | null;
    last_error: string | null;
    hype_rank: number | null;
    kind: string;
    uploader_label: string | null;
    reject_reason: string | null;
  }>(
    `select p.id, p.status, p.processing, p.original_filename, p.width, p.height, p.editorial_rank, p.no_tags_ack,
            p.created_at, p.published_at, v.object_key as thumb_key,
            (select count(*)::int from social.people_tags t where t.photo_id = p.id) as people,
            (select count(*)::int from social.product_tags t where t.photo_id = p.id) as products,
            (select count(*)::int from social.likes l where l.photo_id = p.id) as likes,
            (select count(*)::int from social.comments c where c.photo_id = p.id and c.deleted_at is null) as comments,
            j.id as job_id, j.last_error, s.rank as hype_rank, p.kind, ug.display_label as uploader_label, p.reject_reason
       from social.photos p
       left join social.guests ug on ug.id = p.uploader_guest_id
       left join social.media_variants v on v.photo_id = p.id and v.variant = 'thumb'
       left join social.upload_jobs j on j.photo_id = p.id
       left join social.ranking_scores s on s.photo_id = p.id
      where ${where}
      order by ${LIST_ORDER}
      limit 2000`,
  );
  const s = await storage();
  return Promise.all(
    rows.map(async (r) => ({ ...r, thumb: r.thumb_key ? await s.signedGet(r.thumb_key) : null, thumb_key: undefined })),
  );
}

async function nextRank(d: Db) {
  const [row] = await d.query<{ n: number }>(`select coalesce(max(editorial_rank), 0)::int + 1 as n from social.photos where status <> 'deleted'`);
  return row.n;
}

/**
 * Publish: only a processed photo, and only once it has tags or an explicit
 * "no people or products to tag". A photo without a running-order number gets
 * the next one, so new photos join the end of the editorial order.
 */
export async function publish(d: Db, adminId: string, photoId: string) {
  const [p] = await d.query<{ status: string; processing: string; no_tags_ack: boolean; editorial_rank: number | null; tags: number; kind: string }>(
    `select status, processing, no_tags_ack, editorial_rank, kind,
       (select count(*)::int from social.people_tags where photo_id = p.id) + (select count(*)::int from social.product_tags where photo_id = p.id) as tags
       from social.photos p where id = $1`,
    [photoId],
  );
  if (!p) throw new HttpError(404, "not_found", "Photo not found.");
  if (p.status === "published") return;
  if (p.processing !== "ready") throw new HttpError(409, "not_ready", "This photo hasn’t finished processing.");
  if (!["pending_review", "unpublished", "rejected"].includes(p.status)) throw new HttpError(409, "bad_status", "This photo can’t be published.");
  if (!p.tags && !p.no_tags_ack) {
    throw new HttpError(409, "needs_tags", "Tag the people in it, or tick “No people or products to tag”, before publishing.");
  }
  await d.query(
    `update social.photos set status = 'published', published_at = coalesce(published_at, now()), reject_reason = null,
       editorial_rank = coalesce(editorial_rank, $2), updated_at = now() where id = $1`,
    [photoId, p.editorial_rank ?? (await nextRank(d))],
  );
  await audit(d, adminId, "photo_published", "photo", photoId);
  await notifyTagged(d, photoId);
  if (p.kind === "guest" && p.status !== "unpublished") await notifyUploadDecision(d, photoId, true, null);
}

/** Turns down a guest's upload, optionally with a reason the guest will see. */
export async function reject(d: Db, adminId: string, photoId: string, reason: string | null) {
  const rows = await d.query(
    `update social.photos set status = 'rejected', reject_reason = $2, updated_at = now()
      where id = $1 and kind = 'guest' and status in ('pending_review', 'unpublished') returning id`,
    [photoId, reason],
  );
  if (!rows.length) throw new HttpError(409, "bad_status", "Only a guest’s photo that isn’t published can be rejected.");
  await audit(d, adminId, "photo_rejected", "photo", photoId, { withReason: Boolean(reason) });
  await notifyUploadDecision(d, photoId, false, reason);
}

export async function unpublish(d: Db, adminId: string, photoId: string) {
  await d.query(`update social.photos set status = 'unpublished', updated_at = now() where id = $1 and status = 'published'`, [photoId]);
  await audit(d, adminId, "photo_unpublished", "photo", photoId);
}

/**
 * Turns a photo a quarter turn (90 = clockwise, -90 = anticlockwise): the
 * original is rotated and re-encoded, the preview and thumbnail are rebuilt
 * under new names (so no browser shows a cached sideways copy), and every tag
 * is turned with the picture so it still points at the same person.
 */
export async function rotatePhoto(d: Db, adminId: string, photoId: string, degrees: 90 | -90) {
  const [orig] = await d.query<{ object_key: string }>(
    `select v.object_key from social.media_variants v join social.photos p on p.id = v.photo_id
      where v.photo_id = $1 and v.variant = 'original' and p.processing = 'ready' and p.status <> 'deleted'`,
    [photoId],
  );
  if (!orig) throw new HttpError(409, "not_ready", "This photo hasn’t finished processing.");
  const s = await storage();
  const old = await d.query<{ object_key: string }>(`select object_key from social.media_variants where photo_id = $1`, [photoId]);
  const rotated = await rotateOriginal(await s.get(orig.object_key), degrees);
  await storePhotoMedia(d, photoId, rotated, `${photoId}-${randomId().slice(0, 8)}`);
  const cw = degrees === 90;
  await d.tx(async (t) => {
    // The share JPEG was made from the old preview; it is remade on next use.
    await t.query(`delete from social.media_variants where photo_id = $1 and variant = 'share'`, [photoId]);
    for (const table of ["social.people_tags", "social.product_tags"]) {
      await t.query(
        cw
          ? `update ${table} set x = 1 - y, y = x, label_dx = -label_dy, label_dy = label_dx where photo_id = $1`
          : `update ${table} set x = y, y = 1 - x, label_dx = label_dy, label_dy = -label_dx where photo_id = $1`,
        [photoId],
      );
    }
    await audit(t, adminId, "photo_rotated", "photo", photoId, { degrees });
  });
  const current = new Set(
    (await d.query<{ object_key: string }>(`select object_key from social.media_variants where photo_id = $1`, [photoId])).map((r) => r.object_key),
  );
  for (const { object_key } of old) {
    if (!current.has(object_key)) await s.remove(object_key).catch(() => {});
  }
}

/** Deletes every stored version of the photo and its row; the audit entry stays. */
export async function deletePhoto(d: Db, adminId: string, photoId: string) {
  const variants = await d.query<{ object_key: string }>(`select object_key from social.media_variants where photo_id = $1`, [photoId]);
  const jobs = await d.query<{ staged_key: string }>(`select staged_key from social.upload_jobs where photo_id = $1`, [photoId]);
  const s = await storage();
  for (const k of [...variants.map((v) => v.object_key), ...jobs.map((j) => j.staged_key)]) {
    await s.remove(k);
  }
  const [row] = await d.query<{ original_filename: string | null }>(
    `delete from social.photos where id = $1 returning original_filename`,
    [photoId],
  );
  if (!row) throw new HttpError(404, "not_found", "Photo not found.");
  await audit(d, adminId, "photo_deleted", "photo", photoId, { filename: row.original_filename });
}

export async function setRank(d: Db, adminId: string, photoId: string, rank: number | null) {
  if (rank !== null && (!Number.isInteger(rank) || rank < 1 || rank > 100_000)) {
    throw new HttpError(400, "bad_rank", "Use a whole number from 1 upwards, or leave it empty.");
  }
  await d.query(`update social.photos set editorial_rank = $2, updated_at = now() where id = $1`, [photoId, rank]);
  await audit(d, adminId, "photo_rank_set", "photo", photoId, { rank });
}

export async function setNoTags(d: Db, adminId: string, photoId: string, value: boolean) {
  await d.query(`update social.photos set no_tags_ack = $2, updated_at = now() where id = $1`, [photoId, value]);
  await audit(d, adminId, "photo_no_tags_set", "photo", photoId, { value });
}

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------

export async function photoForEditing(d: Db, photoId: string) {
  const [p] = await d.query<{
    id: string;
    status: string;
    processing: string;
    width: number;
    height: number;
    original_filename: string | null;
    editorial_rank: number | null;
    no_tags_ack: boolean;
    preview_key: string | null;
    kind: string;
    uploader_label: string | null;
    reject_reason: string | null;
  }>(
    `select p.id, p.status, p.processing, p.width, p.height, p.original_filename, p.editorial_rank, p.no_tags_ack,
            v.object_key as preview_key, p.kind, ug.display_label as uploader_label, p.reject_reason
       from social.photos p left join social.media_variants v on v.photo_id = p.id and v.variant = 'preview'
       left join social.guests ug on ug.id = p.uploader_guest_id
      where p.id = $1`,
    [photoId],
  );
  if (!p) throw new HttpError(404, "not_found", "Photo not found.");
  const people = await d.query<{
    id: string;
    guest_id: string;
    label: string;
    first_name: string;
    last_name: string;
    x: number;
    y: number;
    dx: number;
    dy: number;
  }>(
    `select t.id, t.guest_id, g.display_label as label, gp.first_name, gp.last_name, t.x, t.y, t.label_dx as dx, t.label_dy as dy
       from social.people_tags t join social.guests g on g.id = t.guest_id
       join social.guest_private gp on gp.guest_id = g.id where t.photo_id = $1 order by t.x`,
    [photoId],
  );
  const products = await d.query<{ id: string; product_id: string; name: string; url: string; x: number; y: number; dx: number; dy: number }>(
    `select t.id, t.product_id, pr.name, pr.url, t.x, t.y, t.label_dx as dx, t.label_dy as dy from social.product_tags t
       join social.products pr on pr.id = t.product_id where t.photo_id = $1 order by t.x`,
    [photoId],
  );
  const preview = p.preview_key ? await (await storage()).signedGet(p.preview_key) : null;
  return { ...p, preview_key: undefined, preview, people, products };
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));

export async function addPersonTag(d: Db, adminId: string, photoId: string, guestId: string, x: number, y: number) {
  const [g] = await d.query(`select 1 from social.guests where id = $1`, [guestId]);
  if (!g) throw new HttpError(404, "not_found", "Guest not found.");
  // Re-tagging the same person moves their tag rather than adding a second.
  await d.query(
    `insert into social.people_tags (id, photo_id, guest_id, x, y, label_dy, created_by) values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (photo_id, guest_id) do update set x = excluded.x, y = excluded.y`,
    [randomId(), photoId, guestId, clamp(x), clamp(y), defaultDy(y), adminId],
  );
  await audit(d, adminId, "tag_person_set", "photo", photoId, { guestId });
  // Already live: the newly tagged person hears now. Drafts notify on publish.
  await notifyTagged(d, photoId, guestId);
}

export async function addProductTag(d: Db, adminId: string, photoId: string, productId: string, x: number, y: number) {
  const [p] = await d.query(`select 1 from social.products where id = $1 and active`, [productId]);
  if (!p) throw new HttpError(404, "not_found", "Product not found or not active.");
  await d.query(
    `insert into social.product_tags (id, photo_id, product_id, x, y, label_dy, created_by) values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (photo_id, product_id) do update set x = excluded.x, y = excluded.y`,
    [randomId(), photoId, productId, clamp(x), clamp(y), defaultDy(y), adminId],
  );
  await audit(d, adminId, "tag_product_set", "photo", photoId, { productId });
}

/** New boxes go just below the dot, or just above it near the bottom edge. */
function defaultDy(y: number) {
  return y > 0.8 ? -0.09 : 0.09;
}

/**
 * Moves a tag's label box relative to its dot. Offsets are fractions of the
 * photo, and the box is kept inside the frame.
 */
export async function setLabelOffset(d: Db, adminId: string, kind: "person" | "product", tagId: string, dx: number, dy: number) {
  const table = kind === "person" ? "social.people_tags" : "social.product_tags";
  const [t] = await d.query<{ photo_id: string; x: number; y: number }>(`select photo_id, x, y from ${table} where id = $1`, [tagId]);
  if (!t) throw new HttpError(404, "not_found", "Tag not found.");
  const bx = Math.min(0.97, Math.max(0.03, t.x + dx));
  const by = Math.min(0.97, Math.max(0.03, t.y + dy));
  await d.query(`update ${table} set label_dx = $2, label_dy = $3 where id = $1`, [tagId, bx - t.x, by - t.y]);
  await audit(d, adminId, `tag_${kind}_label_moved`, "photo", t.photo_id);
}

/**
 * Moves a tag's dot (what it points at). The label box stays where it was on
 * the photo, so only its offset from the dot changes.
 */
export async function moveTagDot(d: Db, adminId: string, kind: "person" | "product", tagId: string, x: number, y: number) {
  const table = kind === "person" ? "social.people_tags" : "social.product_tags";
  const [t] = await d.query<{ photo_id: string; x: number; y: number; dx: number; dy: number }>(
    `select photo_id, x, y, label_dx as dx, label_dy as dy from ${table} where id = $1`,
    [tagId],
  );
  if (!t) throw new HttpError(404, "not_found", "Tag not found.");
  const nx = clamp(x);
  const ny = clamp(y);
  const bx = Math.min(0.97, Math.max(0.03, t.x + t.dx));
  const by = Math.min(0.97, Math.max(0.03, t.y + t.dy));
  await d.query(`update ${table} set x = $2, y = $3, label_dx = $4, label_dy = $5 where id = $1`, [tagId, nx, ny, bx - nx, by - ny]);
  await audit(d, adminId, `tag_${kind}_moved`, "photo", t.photo_id);
}

export async function removeTag(d: Db, adminId: string, kind: "person" | "product", tagId: string) {
  const table = kind === "person" ? "social.people_tags" : "social.product_tags";
  const [row] = await d.query<{ photo_id: string }>(`delete from ${table} where id = $1 returning photo_id`, [tagId]);
  if (row) await audit(d, adminId, `tag_${kind}_removed`, "photo", row.photo_id);
}

/** Admin name search: every guest, with full names, for tagging. Admin-only route. */
export async function searchGuestsForTagging(d: Db, q: string) {
  const { nameKey } = await import("./names");
  const k = nameKey(q);
  if (!k) return [];
  const [first, ...rest] = k.split(" ");
  return d.query<{ id: string; label: string; full_name: string }>(
    `select g.id, g.display_label as label, trim(p.first_name || ' ' || p.last_name) as full_name
       from social.guests g join social.guest_private p on p.guest_id = g.id
      where g.status = 'active'
        and (g.first_key like $1 || '%' or p.last_key like $1 || '%' or lower(g.display_label) like $3 || '%')
        and ($2 = '' or p.last_key like $2 || '%')
      order by g.display_label limit 10`,
    [first.replace(/[\\%_]/g, "\\$&"), rest.join("").replace(/[\\%_]/g, "\\$&"), k.replace(/[\\%_]/g, "\\$&")],
  );
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

const PRODUCT_URL = /^https:\/\/(www\.)?padre65\.com\/[^\s]*$/;

export async function listProducts(d: Db) {
  return d.query<{ id: string; name: string; url: string; active: boolean; tags: number }>(
    `select pr.id, pr.name, pr.url, pr.active, (select count(*)::int from social.product_tags t where t.product_id = pr.id) as tags
       from social.products pr order by pr.active desc, lower(pr.name)`,
  );
}

export async function saveProduct(d: Db, adminId: string, p: { id: string; name: string; url: string; active: boolean }) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(p.id)) throw new HttpError(400, "bad_id", "ID: lower-case letters, numbers and dashes.");
  if (!p.name.trim()) throw new HttpError(400, "no_name", "Give the product a name.");
  if (!PRODUCT_URL.test(p.url)) throw new HttpError(400, "bad_url", "The link must be a padre65.com address starting https://");
  await d.query(
    `insert into social.products (id, name, url, active) values ($1, $2, $3, $4)
     on conflict (id) do update set name = excluded.name, url = excluded.url, active = excluded.active, updated_at = now()`,
    [p.id, p.name.trim().slice(0, 120), p.url, p.active],
  );
  await audit(d, adminId, "product_saved", "product", p.id);
}

/**
 * Adds every product published on padre65.com (Shopify's public
 * /products.json). A product already listed here, by ID or by link, is left
 * exactly as it is, so names and "hidden" choices made here survive a re-run.
 */
export async function importShopProducts(d: Db, adminId: string) {
  type ShopProduct = { handle: string; title: string; images?: { src: string }[] };
  const items: ShopProduct[] = [];
  for (let page = 1; page <= 10; page++) {
    const res = await fetch(`https://padre65.com/products.json?limit=250&page=${page}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new HttpError(502, "shop_unavailable", "Couldn’t reach padre65.com. Try again in a minute.");
    const batch = ((await res.json()) as { products?: ShopProduct[] }).products ?? [];
    items.push(...batch);
    if (batch.length < 250) break;
  }
  let added = 0;
  for (const p of items) {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(p.handle) || !p.title?.trim()) continue;
    const url = `https://padre65.com/products/${p.handle}`;
    const rows = await d.query(
      `insert into social.products (id, name, url, thumbnail_url, active)
       select $1, $2, $3::text, $4, true where not exists (select 1 from social.products where url = $3::text)
       on conflict (id) do nothing returning id`,
      [p.handle, p.title.trim().slice(0, 120), url, p.images?.[0]?.src ?? null],
    );
    added += rows.length;
  }
  await audit(d, adminId, "products_imported", "product", null, { added, seen: items.length });
  return { added, seen: items.length };
}
