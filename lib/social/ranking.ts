import "server-only";

import type { Db } from "./db";
import { computeHype, DEFAULT_HYPE, type HypeConfig } from "./hype";

/**
 * Builds the Hype ranking from aggregates, at most once per five minutes.
 *
 * There is no always-on worker (and Vercel Hobby cron runs once a day), so the
 * ranking is rebuilt lazily: the first gallery request after the bucket rolls
 * over claims it by inserting the bucket number, which is unique — exactly one
 * instance wins and rebuilds; everyone else carries on with the previous
 * scores. Admins can force a rebuild.
 */

const CADENCE_SEC = 300;

export async function liveConfig(d: Db): Promise<{ id: number | null; config: HypeConfig }> {
  const [row] = await d.query<{ id: number; config: HypeConfig }>(
    `select id, config from social.ranking_config order by id desc limit 1`,
  );
  return row ? { id: Number(row.id), config: { ...DEFAULT_HYPE, ...row.config } } : { id: null, config: DEFAULT_HYPE };
}

export async function ensureRanking(d: Db, force = false): Promise<void> {
  const bucket = force ? -Date.now() : Math.floor(Date.now() / 1000 / CADENCE_SEC);
  const claimed = await d.query<{ id: number }>(
    `insert into social.ranking_runs (bucket) values ($1) on conflict (bucket) do nothing returning id`,
    [bucket],
  );
  if (!claimed.length) return;
  await rebuild(d, Number(claimed[0].id));
}

const ELIGIBLE = `g.status = 'active' and g.is_test = false`;

async function rebuild(d: Db, runId: number) {
  const { id: configId, config } = await liveConfig(d);

  const photos = await d.query<{
    id: string;
    editorial_rank: number | null;
    published_at: Date;
    likes: number;
    commenters: number;
    downloaders: number;
    viewers: number;
  }>(
    `with pub as (
       select id, editorial_rank, published_at, uploader_guest_id from social.photos
        where status = 'published' and processing = 'ready'
     )
     select p.id, p.editorial_rank, p.published_at,
       (select count(*)::int from social.likes l join social.guests g on g.id = l.guest_id
         where l.photo_id = p.id and ${ELIGIBLE} and l.guest_id is distinct from p.uploader_guest_id) as likes,
       (select count(distinct c.author_guest_id)::int from social.comments c join social.guests g on g.id = c.author_guest_id
         where c.photo_id = p.id and c.deleted_at is null and ${ELIGIBLE}
           and c.author_guest_id is distinct from p.uploader_guest_id) as commenters,
       (select count(distinct x.guest_id)::int from social.download_events x join social.guests g on g.id = x.guest_id
         where x.photo_id = p.id and ${ELIGIBLE} and x.guest_id is distinct from p.uploader_guest_id) as downloaders,
       (select count(*)::int from social.qualified_views v join social.guests g on g.id = v.guest_id
         where v.photo_id = p.id and ${ELIGIBLE} and v.guest_id is distinct from p.uploader_guest_id) as viewers
     from pub p`,
  );

  const [{ u }] = await d.query<{ u: number }>(
    `with pub as (select id, uploader_guest_id from social.photos where status = 'published' and processing = 'ready'),
     acts as (
       select l.guest_id, l.photo_id from social.likes l
       union select c.author_guest_id, c.photo_id from social.comments c where c.deleted_at is null
       union select x.guest_id, x.photo_id from social.download_events x where x.guest_id is not null
     )
     select count(distinct a.guest_id)::int as u
       from acts a join pub p on p.id = a.photo_id join social.guests g on g.id = a.guest_id
      where ${ELIGIBLE} and a.guest_id is distinct from p.uploader_guest_id`,
  );

  const scores = computeHype(
    photos.map((p) => ({
      id: p.id,
      editorialRank: p.editorial_rank,
      publishedAt: new Date(p.published_at).getTime(),
      likes: p.likes,
      commenters: p.commenters,
      downloaders: p.downloaders,
      viewers: p.viewers,
    })),
    u,
    config,
  );
  const byId = new Map(photos.map((p) => [p.id, p]));
  const maxR = Math.max(0, ...scores.map((s) => s.r));

  await d.tx(async (t) => {
    for (const s of scores) {
      const p = byId.get(s.id)!;
      await t.query(
        `insert into social.ranking_scores as rs
           (photo_id, run_id, likes, commenters, downloaders, viewers, e, r, g, alpha, h, rank, prev_rank)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, null)
         on conflict (photo_id) do update set run_id = excluded.run_id, likes = excluded.likes,
           commenters = excluded.commenters, downloaders = excluded.downloaders, viewers = excluded.viewers,
           e = excluded.e, r = excluded.r, g = excluded.g, alpha = excluded.alpha, h = excluded.h,
           prev_rank = rs.rank, rank = excluded.rank`,
        [s.id, runId, p.likes, p.commenters, p.downloaders, p.viewers, s.e, s.r, s.g, s.alpha, s.h, s.rank],
      );
    }
    await t.query(
      `update social.ranking_runs set finished_at = now(), config_id = $2, participants = $3, max_r = $4 where id = $1`,
      [runId, configId, u, maxR],
    );
  });
}

/**
 * Published photo IDs in Hype order. Photos published since the last rebuild
 * have no score yet and follow, by editorial rank then publication.
 */
export async function orderedPhotoIds(d: Db, onlyTaggedGuest?: string): Promise<string[]> {
  const rows = await d.query<{ id: string }>(
    `select p.id from social.photos p
       left join social.ranking_scores s on s.photo_id = p.id
      where p.status = 'published' and p.processing = 'ready'
        and ($1::uuid is null or exists (select 1 from social.people_tags t where t.photo_id = p.id and t.guest_id = $1::uuid))
      order by s.rank asc nulls last, p.editorial_rank asc nulls last, p.published_at asc, p.id asc`,
    [onlyTaggedGuest ?? null],
  );
  return rows.map((r) => r.id);
}
