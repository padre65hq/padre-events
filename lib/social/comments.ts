import "server-only";

import type { Db } from "./db";
import { HttpError } from "./http";
import { randomId } from "./secrets";

/**
 * Comments are plain text. A mention is stored as a token, @[guest-uuid],
 * bound to an id rather than a name, and rendered with the guest's current
 * label at read time. Nothing a guest types is ever rendered as HTML.
 */

export const MAX_COMMENT = 1000;
const PAGE = 30;
const TOKEN = /@\[([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/gi;

export type CommentOut = {
  id: string;
  author: { id: string | null; label: string };
  body: string;
  createdAt: string;
  mine: boolean;
};

function clean(body: string) {
  return body
    .normalize("NFC")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function postComment(d: Db, photoId: string, guestId: string, raw: string, requestId: string) {
  const body = clean(raw);
  const mentionIds = [...new Set([...body.matchAll(TOKEN)].map((m) => m[1].toLowerCase()))];
  const visibleLength = body.replace(TOKEN, "@xxxxxxxx").length;
  if (!body) throw new HttpError(400, "empty", "Write something first.");
  if (visibleLength > MAX_COMMENT) throw new HttpError(400, "too_long", `Comments can be up to ${MAX_COMMENT} characters.`);
  if (mentionIds.length > 10) throw new HttpError(400, "too_many_mentions", "Mention up to ten people.");

  if (mentionIds.length) {
    const found = await d.query<{ id: string }>(
      `select id from social.guests where id = any($1::uuid[]) and status = 'active'`,
      [mentionIds],
    );
    if (found.length !== mentionIds.length) throw new HttpError(400, "bad_mention", "Someone you mentioned can't be found.");
  }

  return d.tx(async (t) => {
    const inserted = await t.query<{ id: string }>(
      `insert into social.comments (id, photo_id, author_guest_id, body, client_request_id)
       values ($1, $2, $3, $4, $5)
       on conflict (author_guest_id, client_request_id) do nothing returning id`,
      [randomId(), photoId, guestId, body, requestId],
    );
    let id = inserted[0]?.id;
    if (!id) {
      // A retry of a request that already succeeded: hand back the original.
      const [existing] = await t.query<{ id: string }>(
        `select id from social.comments where author_guest_id = $1 and client_request_id = $2`,
        [guestId, requestId],
      );
      id = existing.id;
    } else {
      for (const m of mentionIds) {
        await t.query(`insert into social.comment_mentions (comment_id, guest_id) values ($1, $2) on conflict do nothing`, [
          id,
          m,
        ]);
      }
    }
    const [{ n }] = await t.query<{ n: number }>(
      `select count(*)::int as n from social.comments where photo_id = $1 and deleted_at is null`,
      [photoId],
    );
    const out = await commentsByIds(t, [id], guestId);
    return { comment: out.items[0], labels: out.labels, comments: n };
  });
}

async function commentsByIds(d: Db, ids: string[], viewer: string) {
  const rows = await d.query<{
    id: string;
    author_guest_id: string | null;
    label: string | null;
    body: string;
    created_at: Date;
  }>(
    `select c.id, c.author_guest_id, g.display_label as label, c.body, c.created_at
       from social.comments c left join social.guests g on g.id = c.author_guest_id
      where c.id = any($1::uuid[]) and c.deleted_at is null order by c.created_at, c.id`,
    [ids],
  );
  return shape(d, rows, viewer);
}

async function shape(
  d: Db,
  rows: { id: string; author_guest_id: string | null; label: string | null; body: string; created_at: Date }[],
  viewer: string,
) {
  const mentioned = [...new Set(rows.flatMap((r) => [...r.body.matchAll(TOKEN)].map((m) => m[1].toLowerCase())))];
  const labels: Record<string, string> = {};
  if (mentioned.length) {
    for (const r of await d.query<{ id: string; display_label: string }>(
      `select id, display_label from social.guests where id = any($1::uuid[])`,
      [mentioned],
    )) {
      labels[r.id] = r.display_label;
    }
  }
  const items: CommentOut[] = rows.map((r) => ({
    id: r.id,
    author: { id: r.author_guest_id, label: r.label ?? "Padre65" },
    body: r.body,
    createdAt: new Date(r.created_at).toISOString(),
    mine: r.author_guest_id === viewer,
  }));
  return { items, labels };
}

/** Oldest first, thirty at a time; the cursor is the last (time, id) seen. */
export async function listComments(d: Db, photoId: string, viewer: string, cursor: string | null) {
  let after: [string, string] | null = null;
  if (cursor) {
    const [ts, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
    if (ts && /^[0-9a-f-]{36}$/i.test(id ?? "") && !Number.isNaN(Date.parse(ts))) after = [ts, id];
  }
  const rows = await d.query<{
    id: string;
    author_guest_id: string | null;
    label: string | null;
    body: string;
    created_at: Date;
  }>(
    `select c.id, c.author_guest_id, g.display_label as label, c.body, c.created_at
       from social.comments c left join social.guests g on g.id = c.author_guest_id
      where c.photo_id = $1 and c.deleted_at is null
        and ($2::timestamptz is null or (c.created_at, c.id) > ($2::timestamptz, $3::uuid))
      order by c.created_at, c.id limit $4`,
    [photoId, after?.[0] ?? null, after?.[1] ?? null, PAGE + 1],
  );
  const more = rows.length > PAGE;
  const page = rows.slice(0, PAGE);
  const last = page[page.length - 1];
  const out = await shape(d, page, viewer);
  return {
    ...out,
    next: more && last ? Buffer.from(`${new Date(last.created_at).toISOString()}|${last.id}`).toString("base64url") : null,
  };
}

export async function deleteOwnComment(d: Db, commentId: string, guestId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(commentId)) throw new HttpError(404, "not_found");
  const rows = await d.query(
    `update social.comments set deleted_at = now(), deleted_by = 'author'
      where id = $1 and author_guest_id = $2 and deleted_at is null returning id`,
    [commentId, guestId],
  );
  if (!rows.length) {
    // Already deleted is success: a retried delete must not error.
    const [exists] = await d.query(`select 1 from social.comments where id = $1 and author_guest_id = $2`, [
      commentId,
      guestId,
    ]);
    if (!exists) throw new HttpError(404, "not_found");
  }
}
