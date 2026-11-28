-- Replies, comment likes, a shareable JPEG, and the notification kinds they need.

-- One level of threading, as on Instagram: a reply's parent is always a
-- top-level comment. Replying to a reply attaches to the same thread.
alter table social.comments add column parent_id uuid references social.comments (id) on delete cascade;
create index comments_parent_idx on social.comments (parent_id, created_at, id) where parent_id is not null;

create table social.comment_likes (
  comment_id uuid not null references social.comments (id) on delete cascade,
  guest_id   uuid not null references social.guests (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, guest_id)
);
alter table social.comment_likes enable row level security;

-- A JPEG made on first share or save: what the phone's share sheet (and
-- Instagram, and the Photos app) accept everywhere.
alter table social.media_variants drop constraint media_variants_variant_check;
alter table social.media_variants add constraint media_variants_variant_check
  check (variant in ('original', 'preview', 'thumb', 'share'));

alter table social.notifications drop constraint notifications_kind_check;
alter table social.notifications add constraint notifications_kind_check
  check (kind in ('tagged', 'mention', 'reply', 'comment', 'likes', 'comment_likes', 'upload_approved', 'upload_rejected'));

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on social.comment_likes from anon, authenticated';
  end if;
end $$;
