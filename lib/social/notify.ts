import "server-only";

import type { Db } from "./db";
import { randomId } from "./secrets";
import { storage } from "./storage";

/**
 * In-app notifications.
 *
 * One row per recipient per "thing" (dedupe_key), so:
 *   - retries and double clicks never create a second notification;
 *   - several reasons for the same comment (mentioned AND tagged in the photo)
 *     become one notification with the strongest reason;
 *   - likes collect into "Alex and 4 others liked a photo of you";
 *   - liking, unliking and liking again does not notify a second time,
 *     because an actor already in the list does not bump it.
 * Nobody is notified about their own action. Nothing is emailed; a held
 * outbox row is written for each notification so email could be added later.
 */

type Kind = "tagged" | "mention" | "reply" | "comment" | "likes" | "comment_likes" | "upload_approved" | "upload_rejected";

async function upsert(
  d: Db,
  n: {
    recipient: string;
    kind: Kind;
    dedupeKey: string;
    photoId: string;
    commentId?: string | null;
    actorId?: string | null;
    reason?: string | null;
  },
) {
  const actors = n.actorId ? [n.actorId] : [];
  const rows = await d.query<{ id: string; inserted: boolean }>(
    `insert into social.notifications as x (id, recipient_id, kind, dedupe_key, photo_id, comment_id, actor_ids, reason)
     values ($1, $2, $3, $4, $5, $6, $7::uuid[], $8)
     on conflict (recipient_id, dedupe_key) do update set
       actor_ids = x.actor_ids || excluded.actor_ids,
       updated_at = now(),
       read_at = null
     where cardinality(excluded.actor_ids) > 0 and not (excluded.actor_ids[1] = any(x.actor_ids))
     returning id, (xmax = 0) as inserted`,
    [randomId(), n.recipient, n.kind, n.dedupeKey, n.photoId, n.commentId ?? null, actors, n.reason ?? null],
  );
  if (rows[0]?.inserted) {
    await d.query(`insert into social.notification_outbox (notification_id) values ($1)`, [rows[0].id]);
  }
}

async function taggedIn(d: Db, photoId: string): Promise<string[]> {
  const rows = await d.query<{ guest_id: string }>(
    `select t.guest_id from social.people_tags t join social.guests g on g.id = t.guest_id
      where t.photo_id = $1 and g.status = 'active'`,
    [photoId],
  );
  return rows.map((r) => r.guest_id);
}

/**
 * Who hears about activity on a photo: everyone tagged in it, plus the guest
 * who uploaded it (marked "uploader" when they aren't in it themselves).
 */
async function audience(d: Db, photoId: string): Promise<{ id: string; uploader: boolean }[]> {
  const tagged = await taggedIn(d, photoId);
  const [p] = await d.query<{ uploader_guest_id: string | null }>(`select uploader_guest_id from social.photos where id = $1`, [photoId]);
  const out = tagged.map((id) => ({ id, uploader: false }));
  if (p?.uploader_guest_id && !tagged.includes(p.uploader_guest_id)) out.push({ id: p.uploader_guest_id, uploader: true });
  return out;
}

async function isPublished(d: Db, photoId: string) {
  const [r] = await d.query(`select 1 from social.photos where id = $1 and status = 'published' and processing = 'ready'`, [photoId]);
  return Boolean(r);
}

/** A photo was published, or someone was tagged in an already published photo. */
export async function notifyTagged(d: Db, photoId: string, onlyGuest?: string) {
  if (!(await isPublished(d, photoId))) return;
  const people = onlyGuest ? [onlyGuest] : await taggedIn(d, photoId);
  for (const g of people) await upsert(d, { recipient: g, kind: "tagged", dedupeKey: `tagged:${photoId}`, photoId });
}

const STRENGTH: Kind[] = ["mention", "reply", "comment"];

/** A new comment or reply: mentioned people, the person replied to, and people tagged in the photo. */
export async function notifyComment(
  d: Db,
  c: { id: string; photoId: string; authorId: string; mentionIds: string[]; parentAuthorId: string | null },
) {
  const reasons = new Map<string, Kind>();
  const uploaders = new Set<string>();
  const give = (g: string, k: Kind) => {
    if (g === c.authorId) return;
    const cur = reasons.get(g);
    if (!cur || STRENGTH.indexOf(k) < STRENGTH.indexOf(cur)) reasons.set(g, k);
  };
  for (const a of await audience(d, c.photoId)) {
    give(a.id, "comment");
    if (a.uploader) uploaders.add(a.id);
  }
  if (c.parentAuthorId) give(c.parentAuthorId, "reply");
  for (const g of c.mentionIds) give(g, "mention");
  for (const [g, kind] of reasons) {
    await upsert(d, {
      recipient: g,
      kind,
      dedupeKey: `comment:${c.id}`,
      photoId: c.photoId,
      commentId: c.id,
      actorId: c.authorId,
      reason: kind === "comment" && uploaders.has(g) ? "uploader" : null,
    });
  }
}

/** A like on a photo: everyone tagged in it hears, grouped per photo. */
export async function notifyPhotoLike(d: Db, photoId: string, actorId: string) {
  for (const a of await audience(d, photoId)) {
    if (a.id === actorId) continue;
    await upsert(d, { recipient: a.id, kind: "likes", dedupeKey: `likes:${photoId}`, photoId, actorId, reason: a.uploader ? "uploader" : null });
  }
}

/** A like on a comment: its author hears, grouped per comment. */
export async function notifyCommentLike(d: Db, commentId: string, actorId: string) {
  const [c] = await d.query<{ author_guest_id: string | null; photo_id: string }>(
    `select author_guest_id, photo_id from social.comments where id = $1 and deleted_at is null`,
    [commentId],
  );
  if (!c?.author_guest_id || c.author_guest_id === actorId) return;
  await upsert(d, { recipient: c.author_guest_id, kind: "comment_likes", dedupeKey: `clikes:${commentId}`, photoId: c.photo_id, commentId, actorId });
}

/** A guest's upload was published or turned down (with the admin's reason, if any). */
export async function notifyUploadDecision(d: Db, photoId: string, approved: boolean, reason: string | null) {
  const [p] = await d.query<{ uploader_guest_id: string | null }>(`select uploader_guest_id from social.photos where id = $1`, [photoId]);
  if (!p?.uploader_guest_id) return;
  await upsert(d, {
    recipient: p.uploader_guest_id,
    kind: approved ? "upload_approved" : "upload_rejected",
    dedupeKey: `upload:${approved ? "ok" : "no"}:${photoId}`,
    photoId,
    reason,
  });
}

// ---------------------------------------------------------------------------
// Inbox
// ---------------------------------------------------------------------------

/**
 * Only notifications whose photo is still published (and whose comment still
 * exists) are shown, so a withdrawn photo can't leak through its notification.
 */
const VISIBLE = `(n.kind = 'upload_rejected' or (p.status = 'published' and p.processing = 'ready'
  and (n.comment_id is null or exists (select 1 from social.comments c where c.id = n.comment_id and c.deleted_at is null))))`;

export async function unreadCount(d: Db, guestId: string): Promise<number> {
  const [r] = await d.query<{ n: number }>(
    `select count(*)::int as n from social.notifications n join social.photos p on p.id = n.photo_id
      where n.recipient_id = $1 and n.read_at is null and ${VISIBLE}`,
    [guestId],
  );
  return r.n;
}

export async function inbox(d: Db, guestId: string) {
  const rows = await d.query<{
    id: string;
    kind: Kind;
    photo_id: string;
    comment_id: string | null;
    reason: string | null;
    actor_ids: string[];
    updated_at: string;
    read_at: string | null;
    thumb_key: string | null;
  }>(
    `select n.id, n.kind, n.photo_id, n.comment_id, n.reason, n.actor_ids, n.updated_at, n.read_at, v.object_key as thumb_key
       from social.notifications n
       join social.photos p on p.id = n.photo_id
       left join social.media_variants v on v.photo_id = p.id and v.variant = 'thumb'
      where n.recipient_id = $1 and ${VISIBLE}
      order by n.updated_at desc limit 50`,
    [guestId],
  );
  const lastActors = [...new Set(rows.map((r) => r.actor_ids[r.actor_ids.length - 1]).filter(Boolean))];
  const labels = new Map<string, string>();
  if (lastActors.length) {
    for (const g of await d.query<{ id: string; display_label: string }>(
      `select id, display_label from social.guests where id = any($1::uuid[])`,
      [lastActors],
    )) {
      labels.set(g.id, g.display_label);
    }
  }
  const s = await storage();
  return Promise.all(
    rows.map(async (r) => {
      const latest = r.actor_ids[r.actor_ids.length - 1];
      return {
        id: r.id,
        kind: r.kind,
        photoId: r.photo_id,
        commentId: r.comment_id,
        reason: r.reason,
        actor: latest ? (labels.get(latest) ?? "Someone") : null,
        others: Math.max(0, new Set(r.actor_ids).size - 1),
        at: new Date(r.updated_at).toISOString(),
        read: Boolean(r.read_at),
        thumb: r.thumb_key ? await s.signedGet(r.thumb_key) : null,
      };
    }),
  );
}

export async function markRead(d: Db, guestId: string, ids: string[] | "all") {
  if (ids === "all") {
    await d.query(`update social.notifications set read_at = now() where recipient_id = $1 and read_at is null`, [guestId]);
  } else if (ids.length) {
    await d.query(
      `update social.notifications set read_at = now() where recipient_id = $1 and id = any($2::uuid[]) and read_at is null`,
      [guestId, ids],
    );
  }
}
