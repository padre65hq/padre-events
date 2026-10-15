import "server-only";

import type { Db } from "./db";
import { HttpError } from "./http";
import { notifyComment, notifyCommentLike } from "./notify";
import { randomId } from "./secrets";

/**
 * Comments are plain text. A mention is stored as a token, @[guest-uuid],
 * bound to an id rather than a name, and rendered with the guest's current
 * label at read time. Nothing a guest types is ever rendered as HTML.
 *
 * Threads are one level deep, as on Instagram: replying to a reply joins the
 * same thread. A top-level comment that has been deleted but still has
 * replies stays as a "deleted" placeholder so the thread keeps its context.
 */

export const MAX_COMMENT = 1000;
const PAGE = 30;
const PREVIEW_REPLIES = 2;
const TOKEN = /@\[([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/gi;
const UUID = /^[0-9a-f-]{36}$/i;

export type CommentOut = {
  id: string;
  parentId: string | null;
  author: { id: string | null; label: string };
  body: string;
  createdAt: string;
  mine: boolean;
  deleted: boolean;
  likes: number;
  liked: boolean;
};

export type ThreadOut = CommentOut & { replyCount: number; replies: CommentOut[] };

type Row = {
  id: string;
  parent_id: string | null;
  author_guest_id: string | null;
  label: string | null;
  body: string;
  created_at: Date;
  deleted_at: Date | null;
  likes: number;
  liked: boolean;
};

const SELECT = `select c.id, c.parent_id, c.author_guest_id, g.display_label as label, c.body, c.created_at, c.deleted_at,
    (select count(*)::int from social.comment_likes l where l.comment_id = c.id) as likes,
    exists (select 1 from social.comment_likes l where l.comment_id = c.id and l.guest_id = $VIEWER) as liked
  from social.comments c left join social.guests g on g.id = c.author_guest_id`;

function select(viewerParam: number) {
  return SELECT.replace("$VIEWER", `$${viewerParam}`);
}

function clean(body: string) {
  return body
    .normalize("NFC")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function labelsFor(d: Db, rows: Row[]) {
  const ids = [...new Set(rows.flatMap((r) => [...r.body.matchAll(TOKEN)].map((m) => m[1].toLowerCase())))];
  const labels: Record<string, string> = {};
  if (ids.length) {
    for (const r of await d.query<{ id: string; display_label: string }>(
      `select id, display_label from social.guests where id = any($1::uuid[])`,
      [ids],
    )) {
      labels[r.id] = r.display_label;
    }
  }
  return labels;
}

function shape(r: Row, viewer: string): CommentOut {
  const deleted = Boolean(r.deleted_at);
  return {
    id: r.id,
    parentId: r.parent_id,
    author: deleted ? { id: null, label: "" } : { id: r.author_guest_id, label: r.label ?? "Padre65" },
    body: deleted ? "" : r.body,
    createdAt: new Date(r.created_at).toISOString(),
    mine: !deleted && r.author_guest_id === viewer,
    deleted,
    likes: deleted ? 0 : r.likes,
    liked: !deleted && r.liked,
  };
}

export async function commentCount(d: Db, photoId: string) {
  const [{ n }] = await d.query<{ n: number }>(
    `select count(*)::int as n from social.comments where photo_id = $1 and deleted_at is null`,
    [photoId],
  );
  return n;
}

export async function postComment(d: Db, photoId: string, guestId: string, raw: string, requestId: string, parentId: string | null) {
  const body = clean(raw);
  const mentionIds = [...new Set([...body.matchAll(TOKEN)].map((m) => m[1].toLowerCase()))];
  const visibleLength = body.replace(TOKEN, "@xxxxxxxx").length;
  if (!body) throw new HttpError(400, "empty", "Write something first.");
  if (visibleLength > MAX_COMMENT) throw new HttpError(400, "too_long", `Comments can be up to ${MAX_COMMENT} characters.`);
  if (mentionIds.length > 10) throw new HttpError(400, "too_many_mentions", "Mention up to ten people.");

  if (mentionIds.length) {
    const found = await d.query<{ id: string }>(`select id from social.guests where id = any($1::uuid[]) and status = 'active'`, [mentionIds]);
    if (found.length !== mentionIds.length) throw new HttpError(400, "bad_mention", "Someone you mentioned can't be found.");
  }

  // A reply to a reply joins the same thread.
  let threadId: string | null = null;
  let repliedTo: string | null = null;
  if (parentId) {
    if (!UUID.test(parentId)) throw new HttpError(400, "bad_parent", "That comment can’t be replied to.");
    const [p] = await d.query<{ id: string; parent_id: string | null; author_guest_id: string | null }>(
      `select id, parent_id, author_guest_id from social.comments where id = $1 and photo_id = $2`,
      [parentId, photoId],
    );
    if (!p) throw new HttpError(404, "no_parent", "That comment is no longer there.");
    threadId = p.parent_id ?? p.id;
    repliedTo = p.author_guest_id;
  }

  const result = await d.tx(async (t) => {
    const inserted = await t.query<{ id: string }>(
      `insert into social.comments (id, photo_id, author_guest_id, body, client_request_id, parent_id)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (author_guest_id, client_request_id) do nothing returning id`,
      [randomId(), photoId, guestId, body, requestId, threadId],
    );
    let id = inserted[0]?.id;
    const isNew = Boolean(id);
    if (!id) {
      // A retry of a request that already succeeded: hand back the original.
      const [existing] = await t.query<{ id: string }>(
        `select id from social.comments where author_guest_id = $1 and client_request_id = $2`,
        [guestId, requestId],
      );
      id = existing.id;
    } else {
      for (const m of mentionIds) {
        await t.query(`insert into social.comment_mentions (comment_id, guest_id) values ($1, $2) on conflict do nothing`, [id, m]);
      }
      await notifyComment(t, { id, photoId, authorId: guestId, mentionIds, parentAuthorId: repliedTo });
    }
    const [row] = await t.query<Row>(`${select(2)} where c.id = $1`, [id, guestId]);
    return { row, isNew };
  });

  return {
    comment: shape(result.row, guestId),
    labels: await labelsFor(d, [result.row]),
    comments: await commentCount(d, photoId),
  };
}

/** Top-level comments, oldest first, thirty at a time, each with its first replies. */
export async function listComments(d: Db, photoId: string, viewer: string, cursor: string | null) {
  let after: [string, string] | null = null;
  if (cursor) {
    const [ts, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
    if (ts && UUID.test(id ?? "") && !Number.isNaN(Date.parse(ts))) after = [ts, id];
  }
  const top = await d.query<Row>(
    `${select(2)}
      where c.photo_id = $1 and c.parent_id is null
        and (c.deleted_at is null or exists (select 1 from social.comments r where r.parent_id = c.id and r.deleted_at is null))
        and ($3::timestamptz is null or (c.created_at, c.id) > ($3::timestamptz, $4::uuid))
      order by c.created_at, c.id limit $5`,
    [photoId, viewer, after?.[0] ?? null, after?.[1] ?? null, PAGE + 1],
  );
  const more = top.length > PAGE;
  const page = top.slice(0, PAGE);

  const ids = page.map((r) => r.id);
  const replies = ids.length
    ? await d.query<Row & { rn: number; total: number }>(
        `select * from (
           ${select(2)}
            where c.parent_id = any($1::uuid[]) and c.deleted_at is null
         ) x
         order by x.created_at, x.id`,
        [ids, viewer],
      )
    : [];
  const byThread = new Map<string, Row[]>();
  for (const r of replies) byThread.set(r.parent_id!, [...(byThread.get(r.parent_id!) ?? []), r]);

  const threads: ThreadOut[] = page.map((r) => {
    const all = byThread.get(r.id) ?? [];
    return { ...shape(r, viewer), replyCount: all.length, replies: all.slice(0, PREVIEW_REPLIES).map((x) => shape(x, viewer)) };
  });
  const last = page[page.length - 1];
  return {
    items: threads,
    labels: await labelsFor(d, [...page, ...replies]),
    next: more && last ? Buffer.from(`${new Date(last.created_at).toISOString()}|${last.id}`).toString("base64url") : null,
  };
}

/** Every reply in one thread, for "View more replies". */
export async function listReplies(d: Db, photoId: string, threadId: string, viewer: string) {
  if (!UUID.test(threadId)) throw new HttpError(404, "not_found");
  const rows = await d.query<Row>(
    `${select(3)} where c.photo_id = $1 and c.parent_id = $2 and c.deleted_at is null order by c.created_at, c.id limit 500`,
    [photoId, threadId, viewer],
  );
  return { items: rows.map((r) => shape(r, viewer)), labels: await labelsFor(d, rows) };
}

/** Sets the like state (not a toggle), so a retry lands in the same place. */
export async function likeComment(d: Db, commentId: string, guestId: string, liked: boolean) {
  if (!UUID.test(commentId)) throw new HttpError(404, "not_found");
  const [c] = await d.query<{ photo_id: string }>(
    `select c.photo_id from social.comments c join social.photos p on p.id = c.photo_id
      where c.id = $1 and c.deleted_at is null and p.status = 'published' and p.processing = 'ready'`,
    [commentId],
  );
  if (!c) throw new HttpError(404, "not_found", "That comment is no longer there.");
  if (liked) {
    const ins = await d.query(`insert into social.comment_likes (comment_id, guest_id) values ($1, $2) on conflict do nothing returning comment_id`, [
      commentId,
      guestId,
    ]);
    if (ins.length) await notifyCommentLike(d, commentId, guestId);
  } else {
    await d.query(`delete from social.comment_likes where comment_id = $1 and guest_id = $2`, [commentId, guestId]);
  }
  const [{ n }] = await d.query<{ n: number }>(`select count(*)::int as n from social.comment_likes where comment_id = $1`, [commentId]);
  return { liked, likes: n };
}

export async function deleteOwnComment(d: Db, commentId: string, guestId: string) {
  if (!UUID.test(commentId)) throw new HttpError(404, "not_found");
  const rows = await d.query(
    `update social.comments set deleted_at = now(), deleted_by = 'author'
      where id = $1 and author_guest_id = $2 and deleted_at is null returning id`,
    [commentId, guestId],
  );
  if (!rows.length) {
    // Already deleted is success: a retried delete must not error.
    const [exists] = await d.query(`select 1 from social.comments where id = $1 and author_guest_id = $2`, [commentId, guestId]);
    if (!exists) throw new HttpError(404, "not_found");
  }
}
